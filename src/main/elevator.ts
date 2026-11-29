import { app } from 'electron';
import child_process from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import sudo from '@vscode/sudo-prompt';
import type { WebContents } from 'electron';
import type { FlashStartPayload } from '../shared/types';
import type { WorkerEvent } from '../shared/ipc';

const READY_TIMEOUT_MS = 30_000;
// `spawnElevated` is expected to hand back a child almost immediately. If it
// hangs (e.g. a polkit prompt that no GUI agent can show), surface an error
// right away instead of waiting out the whole 30s ready timeout.
const WORKER_SPAWN_TIMEOUT_MS = 10_000;

type Child = child_process.ChildProcess | null;

interface ActiveWorker {
  server: net.Server;
  port: number;
  socket: net.Socket | null;
  child: Child;
  /** True once a `complete` frame has been forwarded to the renderer. */
  done: boolean;
  /** Captured stderr of the elevated launcher, for diagnostic error messages. */
  stderr: string;
  /** Root of a staged AppImage runtime (if any); removed on cleanup. */
  stagedRoot: string | null;
}

function normalizeError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function socketOpen(socket: net.Socket | null | undefined): boolean {
  return !!socket && socket.readyState === 'open';
}

/**
 * True when running from an extracted AppImage (the AppImage runtime sets
 * `APPIMAGE`/`APPIMAGE_TMP` and mounts the payload at /tmp/.mount_*). The
 * payload lives on a per-user FUSE mount that a root/elevated process cannot
 * read, so the worker must be re-exec'd from a staged root-readable copy.
 */
function isAppImage(): boolean {
  if (process.env.APPIMAGE || process.env.APPIMAGE_TMP) {
    return true;
  }
  return /\/tmp\/\.mount_/.test(process.execPath);
}

/** A root-readable copy of the running AppImage runtime, staged in temp. */
interface StagedRuntime {
  /** Root of the temp dir — remove this on cleanup. */
  root: string;
  /** Path to the staged Electron executable. */
  electron: string;
  /** Staged app root, mirroring `app.getAppPath()` (…/resources/app.asar). */
  appPath: string;
}

/**
 * Copy the running AppImage *payload root* — the Electron executable together
 * with its sibling shared libraries (`libffmpeg.so`, `libEGL.so`, …) and the
 * `resources/` tree (app.asar, app.asar.unpacked, dist/worker) — into a fresh
 * world-readable temp dir. The worker is re-exec'd from this copy as root; an
 * AppImage's payload lives on a per-user FUSE mount that root cannot read.
 *
 * The whole root (not just the executable) is copied because Electron dlopens
 * its `lib*.so` siblings at runtime via an `$ORIGIN`-relative search; without
 * them the re-exec'd binary fails with "cannot open shared object file". The
 * layout mirrors the original, so worker JS + native module resolution is
 * unchanged — only the location (and root-readability) differs.
 *
 * `os.tmpdir()` (typically /tmp) is safe to execute from here: AppImage itself
 * only runs when /tmp is executable, so an AppImage guarantees an exec-allowed
 * /tmp.
 */
function stageAppImageRuntime(): StagedRuntime {
  const payloadRoot = path.dirname(process.execPath);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ctrlirl-etch-worker-'));
  try {
    // `root` and the payload root are sibling dirs under /tmp (not nested), so
    // this lays the payload's children down flat in `root` — the executable,
    // its .so siblings, and resources/ — giving the re-exec'd Electron the same
    // library layout it had in the image.
    fs.cpSync(payloadRoot, root, { recursive: true, dereference: true });
    fs.chmodSync(root, 0o755);
    const electron = path.join(root, path.basename(process.execPath));
    fs.chmodSync(electron, 0o755);
    return { root, electron, appPath: path.join(root, 'resources', 'app.asar') };
  } catch (error) {
    removeDir(root);
    throw error;
  }
}

/**
 * Best-effort recursive remove of a staged runtime dir. Never throws: the dir
 * is transient, so a cleanup failure must not abort the flash teardown.
 */
function removeDir(dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}

/**
 * Spawns the flash worker with elevated privileges and speaks a line-oriented
 * NDJSON protocol to it over a loopback TCP socket.
 *
 * Why TCP and not stdout: on every platform the worker is launched as a
 * *detached* elevated process (via `sudo-prompt`/`osascript`, `pkexec` or
 * PowerShell RunAs), whose stdout the unprivileged main process cannot read.
 * The worker therefore connects back to a transient server this class owns.
 */
class Elevator {
  private active: ActiveWorker | null = null;

  get isActive(): boolean {
    return this.active !== null;
  }

  /**
   * Start a flash for `payload`. Resolves once the elevated worker has
   * launched and connected back; rejects on escalation refusal, spawn
   * failure, or if the worker never checks in within the timeout.
   */
  start(payload: FlashStartPayload, webContents: WebContents): Promise<void> {
    if (this.active) {
      return Promise.reject(new Error('A flash is already in progress'));
    }

    // AppImage: the running binary + app resources live on a per-user FUSE
    // mount the root worker cannot read. Stage a root-readable copy of the
    // runtime into a temp dir and elevate against that instead.
    let staged: StagedRuntime | null = null;
    if (isAppImage() && process.platform === 'linux') {
      try {
        staged = stageAppImageRuntime();
      } catch (error) {
        return Promise.reject(
          new Error(
            'Flashing from an AppImage needs a root-readable copy of the app, which could not be ' +
              `staged: ${normalizeError(error).message}`,
          ),
        );
      }
    }

    // Remove the staged runtime when a flash ends in a failure path that does
    // not go through `cleanup()` (spawn rejection, port allocation, ready
    // timeout). `cleanup()` owns removal once a worker is recorded; this is the
    // fallback for the rest. Idempotent — safe to call more than once.
    const dropStaged = () => {
      if (!staged) return;
      this.cleanup();
      removeDir(staged.root);
    };

    const server = net.createServer();
    return new Promise<void>((resolve, reject) => {
      server.listen(0, '127.0.0.1', () => {
        const address = server.address();
        if (address === null || typeof address === 'string') {
          server.close();
          dropStaged();
          reject(new Error('Failed to allocate a loopback port'));
          return;
        }
        const port = address.port;
        let settled = false;
        const settle = (error?: Error) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (error) {
            // Failure paths that don't have a recorded worker (spawn rejection,
            // ready timeout) would otherwise leak the staged runtime — tear it
            // down here. Paths that already cleaned up make this a no-op.
            dropStaged();
            reject(error);
          } else {
            resolve();
          }
        };
        const timer = setTimeout(
          () => settle(new Error('The flash worker did not connect in time. Check the privilege escalation dialog.')),
          READY_TIMEOUT_MS,
        );

        // Race the spawn against its own timeout so a silent elevation hang
        // (e.g. no GUI polkit agent to answer the prompt) reports a clear
        // failure immediately.
        const spawnPromise = this.spawnElevated(payload, port, staged).catch((error) => {
          throw normalizeError(error);
        });
        const spawnTimeout = new Promise<never>((_, rejectT) => {
          setTimeout(
            () => rejectT(new Error('The privilege prompt did not start. Ensure a desktop polkit/PowerShell agent is available to authorize elevation.')),
            WORKER_SPAWN_TIMEOUT_MS,
          );
        });

        Promise.race([spawnPromise, spawnTimeout])
          .then((child) => {
            const worker: ActiveWorker = {
              server,
              port,
              socket: null,
              child,
              done: false,
              stderr: '',
              stagedRoot: staged ? staged.root : null,
            };
            this.active = worker;

            // Capture the launcher's stderr so a denied/failed elevation yields
            // an actionable message in the renderer rather than a silent hang.
            child?.stderr?.on?.('data', (d: Buffer) => {
              worker.stderr += d.toString('utf8');
            });

            // If the launcher dies before the worker ever checks in, surface
            // its stderr instead of waiting out the full ready timeout.
            child?.on?.('error', (error: NodeJS.ErrnoException | Error) => {
              if (this.active === worker && !worker.done) {
                const detail = worker.stderr.trim() || error.message;
                this.cleanup();
                settle(new Error(`Failed to start the elevated worker: ${detail}`));
              }
            });
            // The launcher (pkexec / powershell) exits 0 once the worker has
            // been *launched* — the worker itself is a detached grandchild — so
            // only a non-zero exit (denied, no agent, spawn failure) is an error.
            child?.on?.('exit', (code: number | null, signal: NodeJS.Signals | null) => {
              const failed = (code !== null && code !== 0) || (signal !== null && signal !== 'SIGTERM');
              if (this.active === worker && !worker.done && failed) {
                const detail = worker.stderr.trim() || `exited with code ${code ?? 'null'}${signal ? ` (${signal})` : ''}`;
                this.cleanup();
                settle(new Error(`Elevation did not start the worker: ${detail}`));
              }
            });

            server.on('connection', (socket) => {
              worker.socket = socket;
              this.onWorkerSocket(worker, socket, webContents, settle);
            });
          })
          .catch((error) => {
            // No worker was recorded (`this.active` still null), so tear down
            // the transient server directly before reporting the failure.
            server.close();
            settle(normalizeError(error));
          });
      });
    });
  }

  /** Ask the running worker to abort, if one is active. */
  cancel(): void {
    const worker = this.active;
    if (worker && socketOpen(worker.socket)) {
      worker.socket!.write(JSON.stringify({ event: 'cancel' }) + '\n');
    }
    worker?.child?.kill('SIGTERM');
  }

  dispose(): void {
    if (this.active) {
      this.cancel();
      this.cleanup();
    }
  }

  // ------------------------------------------------------------------

  private onWorkerSocket(
    worker: ActiveWorker,
    socket: net.Socket,
    webContents: WebContents,
    settle: (error?: Error) => void,
  ): void {
    socket.setEncoding('utf8');
    let buffer = '';

    socket.on('data', (chunk: string) => {
      buffer += chunk;
      let newline: number;
      while ((newline = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        let event: WorkerEvent;
        try {
          event = JSON.parse(line) as WorkerEvent;
        } catch {
          continue;
        }
        if (event.event === 'ready') {
          settle();
        } else if (event.event === 'complete') {
          worker.done = true;
        }
        webContents.send(`worker:${event.event}`, event.data);
      }
    });

    socket.on('close', () => {
      // The worker leaving without a `complete` frame is an abnormal exit.
      if (this.active === worker && !worker.done) {
        webContents.send('worker:complete', { success: false, error: 'The flash worker exited unexpectedly' });
      }
      if (this.active === worker) {
        this.cleanup();
      }
    });

    socket.on('error', (error) => {
      console.error('[elevator] worker socket error', error);
    });
  }

  private cleanup(): void {
    const worker = this.active;
    if (!worker) return;
    this.active = null;
    worker.socket?.destroy();
    worker.server.close();
    worker.child?.kill('SIGKILL');
    if (worker.stagedRoot) {
      removeDir(worker.stagedRoot);
    }
  }

  // ------------------------------------------------------------------

  /**
   * Path to the worker JS. `root` is the app root (`app.getAppPath()`), which
   * for a staged AppImage copy points at the temp dir so the worker loads from
   * a root-readable tree. Native/worker assets live in app.asar.unpacked.
   */
  private resolveWorkerPath(root: string): string {
    const base = root.replace('app.asar', 'app.asar.unpacked');
    return path.join(base, 'dist', 'worker', 'flash-worker.js');
  }

  private spawnElevated(payload: FlashStartPayload, port: number, staged: StagedRuntime | null): Promise<Child> {
    const cliArgs = ['--listenPort', String(port), '--source', payload.source, '--target', payload.targetDevice];
    const root = staged ? staged.appPath : app.getAppPath();
    const workerJs = this.resolveWorkerPath(root);
    const electron = staged ? staged.electron : process.execPath;
    return process.platform === 'win32'
      ? this.spawnWindows(workerJs, cliArgs, electron)
      : this.spawnPosix(workerJs, cliArgs, electron);
  }

  /**
   * Linux: launch the worker through `pkexec` (polkit) as a *direct* program
   * invocation. Modern polkit denies `pkexec /bin/sh -c <script>` as a command
   * injection vector, so we run `env` (a real binary) which in turn sets
   * `ELECTRON_RUN_AS_NODE` and execs the Electron-as-Node worker. pkexec
   * sanitizes the environment, which is why we can't pass `ELECTRON_RUN_AS_NODE`
   * via the spawn `env` option — `env` sets it on the elevated side.
   *
   * `child` is the `pkexec` *client*, not the worker. The worker is a root
   * grandchild tracked purely over the loopback socket. `child` exits 0 once
   * the worker is launched (success) or non-zero if elevation was denied / no
   * agent was available (failure) — that split is what makes `child.stderr`
   * a reliable diagnostic for the denial case.
   */
  private spawnPosix(workerJs: string, cliArgs: string[], electron: string): Promise<Child> {
    // macOS: sudo-prompt drives `osascript do shell script ... with
    // administrator privileges`, which detaches fully — the worker is tracked
    // over the socket. osascript needs a shell script string, so this path
    // keeps the `exec <electron> <worker> ...` form.
    if (process.platform === 'darwin') {
      const script = `ELECTRON_RUN_AS_NODE=1 exec ${electron} ${workerJs} ${cliArgs
        .map((a) => (a.startsWith('--') ? a : shellQuote(a)))
        .join(' ')}`;
      return new Promise((resolve, reject) => {
        sudo.exec(script, { name: app.name || 'CtrlIRL Etch' }, (error) =>
          error ? reject(new Error(error.message || 'Elevation declined')) : resolve(null),
        );
      });
    }

    // Linux: polkit (pkexec). Direct argv — no shell — with `env` carrying the
    // run-as-node flag into the elevated process.
    return new Promise((resolve, reject) => {
      try {
        const argv = ['/usr/bin/env', 'ELECTRON_RUN_AS_NODE=1', electron, workerJs, ...cliArgs];
        const child = child_process.spawn('pkexec', argv, {
          stdio: ['ignore', 'ignore', 'pipe'],
        });
        child.on('error', (error) => reject(new Error(`Failed to start elevated worker: ${error.message}`)));
        resolve(child);
      } catch (error) {
        reject(normalizeError(error));
      }
    });
  }

  /** Escape a value as a PowerShell single-quoted string literal. */
  private static psQuote(value: string): string {
    return `'${value.replace(/'/g, "''")}'`;
  }

  /**
   * Windows: elevate via PowerShell `Start-Process -Verb RunAs`. The argument
   * list is passed as a PowerShell array so values containing spaces (e.g. a
   * source path under "C:\My Images\...") are not split. `ELECTRON_RUN_AS_NODE`
   * is set in the elevated session before launching.
   */
  private spawnWindows(workerJs: string, cliArgs: string[], electron: string): Promise<Child> {
    const argv = [workerJs, ...cliArgs];
    const argList = `@(${argv.map(Elevator.psQuote).join(',')})`;
    const command =
      `$env:ELECTRON_RUN_AS_NODE='1'; ` +
      `Start-Process -FilePath ${Elevator.psQuote(electron)} -ArgumentList ${argList} -Verb RunAs`;
    return new Promise((resolve) => {
      // `spawn` passes `command` as a single argv element to powershell — no
      // outer shell — so it needs no further quoting. Capture stderr so a UAC
      // denial surfaces; the elevated worker detaches and is tracked via socket.
      const child = child_process.spawn('powershell', ['-NoProfile', '-Command', command], {
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      resolve(child);
    });
  }
}

export const elevator: Elevator = new Elevator();
