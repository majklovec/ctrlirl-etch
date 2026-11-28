/* eslint-disable @typescript-eslint/no-var-requires */
// Privileged flash worker.
//
// Runs as root/Administrator (spawned by main/elevator.ts) in plain Node mode
// (ELECTRON_RUN_AS_NODE). It connects back over a loopback TCP socket and
// streams newline-delimited JSON telemetry. It owns the destructive I/O:
// opening the source image, opening the target disk, and driving
// etcher-sdk's `decompressThenFlash`.
//
// CLI:  --listenPort <port> --source <pathOrUrl> --target <device>

import net from 'node:net';
import {
  multiWrite,
  sourceDestination,
} from 'etcher-sdk';
import { list } from 'drivelist';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDrive = any;

function parseArgs(argv: string[]): { port: number; source: string; target: string } {
  const args = argv.slice(2);
  const get = (flag: string): string | undefined => {
    const i = args.indexOf(flag);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const port = Number(get('--listenPort'));
  const source = get('--source');
  const target = get('--target');
  if (!Number.isInteger(port) || port <= 0 || !source || !target) {
    console.error(
      'Usage: flash-worker --listenPort <port> --source <pathOrUrl> --target <device>',
    );
    process.exit(2);
  }
  return { port, source, target };
}

function isHttp(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

/** Map a source path/URL to an etcher-sdk SourceDestination, wrapping
 *  compressed containers by extension so the engine decompresses before
 *  writing (a bare File/Http would flash the raw compressed bytes). */
async function buildSource(source: string): Promise<sourceDestination.SourceDestination> {
  const base: sourceDestination.SourceDestination = isHttp(source)
    ? new sourceDestination.Http({ url: source })
    : new sourceDestination.File({ path: source });

  const ext = source.split('?')[0].split('#')[0];
  const dot = ext.lastIndexOf('.');
  const suffix = dot >= 0 ? ext.slice(dot).toLowerCase() : '';

  switch (suffix) {
    case '.gz':
      return new sourceDestination.GZipSource(base);
    case '.xz':
      return new sourceDestination.XzSource(base);
    case '.bz2':
      return new sourceDestination.BZip2Source(base);
    case '.zip':
      return new sourceDestination.ZipSource(base);
    default:
      return base;
  }
}

/** Find the target drivelist `Drive` (matched by device or raw path) and wrap
 *  it in a writable BlockDevice. */
async function buildDestination(target: string): Promise<sourceDestination.BlockDevice> {
  const drives = (await list()) as AnyDrive[];
  const drive =
    drives.find((d) => d?.device === target) ??
    drives.find((d) => d?.raw === target);
  if (!drive) {
    throw new Error(`Target device "${target}" was not found. It may have been removed.`);
  }
  // write: open O_RDWR; direct:false for the widest device compatibility;
  // unmountOnSuccess: remount/sync the disk once the flash completes.
  return new sourceDestination.BlockDevice({
    drive,
    write: true,
    direct: false,
    unmountOnSuccess: true,
  });
}

function mapStage(type: multiWrite.WriteStep): 'flashing' | 'verifying' | null {
  switch (type) {
    case 'decompressing':
    case 'flashing':
      return 'flashing';
    case 'verifying':
      return 'verifying';
    default:
      return null; // 'finished'
  }
}

async function runFlash({ source, target }: { source: string; target: string }): Promise<
  { success: boolean; error?: string }
> {
  // Registered *before* the (potentially slow) drive scan so a cancel fired
  // during source/destination setup is still observed.
  const refs: { source?: sourceDestination.SourceDestination; destination?: sourceDestination.BlockDevice } = {};
  setCurrentTeardown(() => {
    cancelRequested = true;
    try {
      void refs.source?.close();
    } catch {
      /* ignore */
    }
    try {
      void refs.destination?.close();
    } catch {
      /* ignore */
    }
  });

  const sourceDest = await buildSource(source);
  refs.source = sourceDest;
  const destination = await buildDestination(target);
  refs.destination = destination;
  let failures = new Map<unknown, Error>();

  const onFail = (_dest: unknown, error: Error) => {
    failures.set(_dest, error);
  };

  const onProgress = (progress: multiWrite.MultiDestinationProgress) => {
    const stage = mapStage(progress.type);
    if (!stage) return;
    socketSend({
      event: 'progress',
      data: {
        stage,
        percentage: progress.percentage ?? null,
        position: progress.position,
        size: progress.size ?? null,
        speed: progress.speed,
        averageSpeed: progress.averageSpeed,
        eta: progress.eta ?? null,
      },
    });
  };

  if (cancelRequested) {
    return { success: false, error: 'Cancelled by user' };
  }

  try {
    const result = await multiWrite.decompressThenFlash({
      source: sourceDest,
      destinations: [destination],
      verify: true,
      onFail,
      onProgress,
    });
    failures = result.failures;
  } finally {
    setCurrentTeardown(null);
  }

  if (cancelRequested) {
    return { success: false, error: 'Cancelled by user' };
  }

  const reasons = [...failures.values()].map((e) => (e instanceof Error ? e.message : String(e)));
  if (reasons.length > 0) {
    return { success: false, error: reasons.join('\n') };
  }
  return { success: true };
}

// ---------------------------------------------------------------------------
// IPC over the loopback socket.
// ---------------------------------------------------------------------------

let socket: net.Socket | undefined;
let currentTeardown: (() => void) | null = null;
// Module-wide so a cancel during the pre-flash (source/destination) phase is
// still observed by runFlash's final result check.
let cancelRequested = false;

function setCurrentTeardown(fn: (() => void) | null): void {
  currentTeardown = fn;
}

function requestCancel(): void {
  cancelRequested = true;
  currentTeardown?.();
}

function socketSend(payload: Record<string, unknown>): void {
  if (socket && socket.readyState === 'open') {
    socket.write(JSON.stringify(payload) + '\n');
  }
}

function connectAndRun(): void {
  const { port, source, target } = parseArgs(process.argv);
  socket = net.createConnection({ host: '127.0.0.1', port });

  socket.on('connect', () => {
    socketSend({ event: 'ready' });
    socketSend({ event: 'log', data: { message: `Flashing ${source} -> ${target}` } });
    void runFlash({ source, target })
      .then((result) => {
        socketSend({ event: 'complete', data: result });
        // Give the write a beat to flush, then exit.
        setTimeout(() => process.exit(result.success ? 0 : 1), 200).unref();
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        socketSend({ event: 'complete', data: { success: false, error: message } });
        setTimeout(() => process.exit(1), 200).unref();
      });
  });

  socket.on('data', (chunk: Buffer) => {
    const text = chunk.toString('utf8');
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      let frame: { event?: string };
      try {
        frame = JSON.parse(line);
      } catch {
        continue;
      }
      if (frame.event === 'cancel') {
        requestCancel();
      }
    }
  });

  socket.on('error', (error) => {
    console.error('[worker] socket error', error.message);
  });
  socket.on('close', () => {
    // Main went away; nothing more to report.
    process.exit(1);
  });
}

// Clean up on hard termination so we don't leave the disk open.
process.on('SIGTERM', () => process.exit(0));
process.on('SIGINT', () => process.exit(0));

if (require.main === module) {
  connectAndRun();
}
