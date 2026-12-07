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

import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { list } from "drivelist";
import { multiWrite, sourceDestination } from "etcher-sdk";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDrive = any;

function parseArgs(argv: string[]): {
    port: number;
    source: string;
    target: string;
} {
    const args = argv.slice(2);
    const get = (flag: string): string | undefined => {
        const i = args.indexOf(flag);
        return i >= 0 ? args[i + 1] : undefined;
    };
    const port = Number(get("--listenPort"));
    const source = get("--source");
    const target = get("--target");
    if (!Number.isInteger(port) || port <= 0 || !source || !target) {
        console.error(
            "Usage: flash-worker --listenPort <port> --source <pathOrUrl> --target <device>",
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
async function buildSource(
    source: string,
): Promise<sourceDestination.SourceDestination> {
    const base: sourceDestination.SourceDestination = isHttp(source)
        ? new sourceDestination.Http({ url: source })
        : new sourceDestination.File({ path: source });

    const ext = source.split("?")[0].split("#")[0];
    const dot = ext.lastIndexOf(".");
    const suffix = dot >= 0 ? ext.slice(dot).toLowerCase() : "";

    switch (suffix) {
        case ".gz":
            return new sourceDestination.GZipSource(base);
        case ".xz":
            return new sourceDestination.XzSource(base);
        case ".bz2":
            return new sourceDestination.BZip2Source(base);
        case ".zip":
            return new sourceDestination.ZipSource(base);
        default:
            return base;
    }
}

// Temp files we create (remote image downloads). Cleaned up on any outcome so
// we never leave several GB in the user's temp dir.
let tempFiles: string[] = [];
function registerTempFile(file: string): void {
    tempFiles.push(file);
}
function cleanupTempFiles(): void {
    for (const f of tempFiles) {
        fs.promises.unlink(f).catch(() => {
            /* best effort */
        });
    }
    tempFiles = [];
}

/**
 * Download a remote image to a local temp file, streaming to disk and emitting
 * `download` progress. Flipping to a local file for the rest of the pipeline is
 * what unlocks the SDK's `decompressFirst` path (which is skipped for URL
 * sources — their metadata name keeps the `.xz` extension, so
 * `isWorthDecompressing` fails) and avoids the in-stream decompress→device
 * backpressure deadlock. Returns the local path to flash.
 */
async function downloadSource(url: string): Promise<string> {
    const ext = url.split("?")[0].split("#")[0];
    const dot = ext.lastIndexOf(".");
    const suffix = dot >= 0 ? ext.slice(dot).toLowerCase() : "";

    const http = new sourceDestination.Http({ url });
    await http.open();
    const meta = await http.getMetadata?.();
    const total: number | undefined =
        meta && typeof meta.size === "number" ? meta.size : undefined;

    // The SDK only takes its proven `decompressFirst` path (decompress to disk,
    // then flash) when the source metadata name ends in a `.img`-family
    // extension. A compressed source reports the filename *with the compression
    // extension stripped* (e.g. `foo.img.xz` -> `foo.img`), so the temp file must
    // be named `...img.xz` (not just `....xz`) to reach that path reliably.
    const compressed = new Set([".xz", ".gz", ".bz2", ".zip"]).has(suffix);
    const tmpName = compressed
        ? `ctrlirl-etch-dl.img${suffix}`
        : `ctrlirl-etch-dl${suffix || ".img"}`;
    const tmpPath = path.join(os.tmpdir(), tmpName);
    registerTempFile(tmpPath);

    const readStream = await http.createReadStream({ emitProgress: false });
    const writeStream = fs.createWriteStream(tmpPath);

    let position = 0;
    let lastEmit = 0;
    const startedAt = Date.now();
    // 1-second windowed speed for a smooth, non-jittery download speed.
    let winPos = 0;
    let winAt = startedAt;
    let lastSpeed = 0;
    const emit = (now: number, final: boolean): void => {
        if (!final && now - lastEmit < 50) return;
        lastEmit = now;

        const elapsedSec = (now - startedAt) / 1000;
        const averageSpeed = elapsedSec > 0 ? position / elapsedSec : 0;
        const winSec = (now - winAt) / 1000;
        if (winSec >= 1) {
            lastSpeed = (position - winPos) / winSec;
            winPos = position;
            winAt = now;
        } else if (position > winPos) {
            lastSpeed = (position - winPos) / Math.max(winSec, 0.2);
        }
        const speed = final
            ? averageSpeed
            : winSec >= 1
              ? lastSpeed
              : averageSpeed;
        const eta = total && speed > 0 ? (total - position) / speed : null;

        socketSend({
            event: "progress",
            data: {
                stage: "download",
                percentage: total
                    ? Math.min(100, (position / total) * 100)
                    : null,
                position,
                size: total ?? null,
                speed,
                averageSpeed,
                eta,
            },
        });
    };

    await new Promise<void>((resolve, reject) => {
        let settled = false;
        const onErr = (err: NodeJS.ErrnoException): void => {
            if (settled) return;
            settled = true;
            reject(err);
        };
        readStream.on("data", (chunk: Buffer) => {
            position += chunk.length;
            emit(Date.now(), false);
        });
        readStream.on("error", onErr);
        writeStream.on("error", onErr);
        writeStream.on("close", () => {
            if (settled) return;
            settled = true;
            emit(Date.now(), true);
            resolve();
        });
        readStream.on("end", () => writeStream.end());
        readStream.pipe(writeStream);
        if (cancelRequested) {
            (readStream as unknown as { destroy: () => void }).destroy();
            writeStream.destroy();
            onErr(new Error("Cancelled by user"));
        }
    });

    try {
        void http.close();
    } catch {
        /* ignore */
    }
    return tmpPath;
}

/** Find the target drivelist `Drive` (matched by device or raw path) and wrap
 *  it in a writable BlockDevice. */
async function buildDestination(
    target: string,
): Promise<sourceDestination.BlockDevice> {
    const drives = (await list()) as AnyDrive[];
    const drive =
        drives.find((d) => d?.device === target) ??
        drives.find((d) => d?.raw === target);
    if (!drive) {
        throw new Error(
            `Target device "${target}" was not found. It may have been removed.`,
        );
    }
    // write: open O_RDWR; direct:true → O_DIRECT so writes go straight to the
    // device instead of stalling in the OS write-cache (avoids the buffered
    // ~1GB burst that freezes progress); unmountOnSuccess: sync/remount on done.
    return new sourceDestination.BlockDevice({
        drive,
        write: true,
        direct: true,
        unmountOnSuccess: true,
    });
}

function mapStage(
    type: multiWrite.WriteStep,
): "decompressing" | "flashing" | "verifying" | null {
    switch (type) {
        case "decompressing":
            return "decompressing";
        case "flashing":
            return "flashing";
        case "verifying":
            return "verifying";
        default:
            return null; // 'finished'
    }
}

async function runFlash({
    source,
    target,
}: {
    source: string;
    target: string;
}): Promise<{ success: boolean; error?: string }> {
    // Registered *before* the (potentially slow) drive scan so a cancel fired
    // during source/destination setup is still observed.
    const refs: {
        source?: sourceDestination.SourceDestination;
        destination?: sourceDestination.BlockDevice;
    } = {};
    let tempDownload: string | null = null;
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
        // A cancel during the download phase must not leave a multi-GB temp file.
        if (tempDownload) {
            fs.promises.unlink(tempDownload).catch(() => {
                /* ignore */
            });
            tempDownload = null;
        }
    });

    // Remote sources: download to a local temp file (emitting `download`
    // progress) so the flash runs from disk. This is what makes the SDK's
    // `decompressFirst` path apply to URL sources — see downloadSource().
    let effectiveSource = source;
    if (isHttp(source)) {
        if (cancelRequested) {
            return { success: false, error: "Cancelled by user" };
        }
        try {
            tempDownload = await downloadSource(source);
        } catch (error: unknown) {
            cleanupTempFiles();
            const message =
                error instanceof Error ? error.message : String(error);
            return { success: false, error: `Download failed: ${message}` };
        }
        effectiveSource = tempDownload;
    }

    const sourceDest = await buildSource(effectiveSource);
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
            event: "progress",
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
        return { success: false, error: "Cancelled by user" };
    }

    try {
        const result = await multiWrite.decompressThenFlash({
            source: sourceDest,
            destinations: [destination],
            verify: true,
            // Decoupling the decompressor from the block-device write stream: the
            // in-stream "decompress -> device" pipeline deadlocks (a lost `drain`
            // under backpressure) on slow/lossy USB mass-storage media. Decompressing
            // to a temp file first means the flash stage streams from a local file
            // (BlockReadStream -> BlockWriteStream), which has well-behaved
            // backpressure. The SDK falls back to the in-stream path automatically
            // when there isn't enough free disk space to hold the decompressed image.
            decompressFirst: true,
            onFail,
            onProgress,
        });
        failures = result.failures;
    } finally {
        setCurrentTeardown(null);
        // Remove the downloaded temp image (if any) on every outcome.
        cleanupTempFiles();
    }

    if (cancelRequested) {
        return { success: false, error: "Cancelled by user" };
    }

    const reasons = [...failures.values()].map((e) =>
        e instanceof Error ? e.message : String(e),
    );
    if (reasons.length > 0) {
        return { success: false, error: reasons.join("\n") };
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
    if (socket && socket.readyState === "open") {
        socket.write(JSON.stringify(payload) + "\n");
    }
}

// ---------------------------------------------------------------------------
// Crash diagnostics.
// The worker runs fully detached: its stderr never reaches the main process.
// Before this guard, any process-killing failure (an unhandled promise
// rejection — the default in Node 15+ — or a native crash via SIGSEGV etc.)
// left the main process with a silent dead socket, surfaced to the user only
// as "The flash worker exited unexpectedly". These handlers forward the real
// failure as a `complete` frame before the process exits.
// ---------------------------------------------------------------------------
let capturedStderr = "";
process.stderr.on("data", (chunk: string | Buffer) => {
    capturedStderr = (capturedStderr + chunk.toString("utf8")).slice(-8192);
});

function stderrTail(): string {
    return capturedStderr.trim().slice(-4096);
}

/**
 * Send a final `complete` frame and only exit once the kernel has accepted
 * the bytes (write callback). A plain buffered write + immediate
 * exit/re-raise can drop the frame, which is exactly the silent-death mode
 * this guard exists to prevent. The 1s cap stops a dead socket from holding
 * a fatal crash hostage.
 */
function reportAndExit(errorText: string, fatalSignal?: NodeJS.Signals): void {
    const frame =
        JSON.stringify({
            event: "complete",
            data: { success: false, error: errorText },
        }) + "\n";
    const die = () =>
        fatalSignal ? process.kill(process.pid, fatalSignal) : process.exit(1);
    if (socket && socket.readyState === "open") {
        const timer = setTimeout(die, 1000);
        socket.write(frame, () => {
            clearTimeout(timer);
            die();
        });
    } else {
        die();
    }
}

process.on("uncaughtException", (error: Error) => {
    reportAndExit(`${error.stack || error.message}\n${stderrTail()}`);
});

process.on("unhandledRejection", (reason: unknown) => {
    const message =
        reason instanceof Error
            ? reason.stack || reason.message
            : String(reason);
    reportAndExit(`${message}\n${stderrTail()}`);
});

for (const signal of ["SIGSEGV", "SIGABRT", "SIGBUS", "SIGILL"] as const) {
    process.on(signal, () => {
        // Best-effort frame (the process state is corrupted); once it is on the
        // wire, hand the fatal signal back to the kernel's default handler.
        reportAndExit(
            `Worker terminated by ${signal}\n${stderrTail()}`,
            signal,
        );
    });
}

function connectAndRun(): void {
    const { port, source, target } = parseArgs(process.argv);
    socket = net.createConnection({ host: "127.0.0.1", port });

    socket.on("connect", () => {
        socketSend({ event: "ready" });
        socketSend({
            event: "log",
            data: { message: `Flashing ${source} -> ${target}` },
        });
        void runFlash({ source, target })
            .then((result) => {
                socketSend({ event: "complete", data: result });
                // Give the write a beat to flush, then exit.
                setTimeout(
                    () => process.exit(result.success ? 0 : 1),
                    200,
                ).unref();
            })
            .catch((error: unknown) => {
                const message =
                    error instanceof Error ? error.message : String(error);
                socketSend({
                    event: "complete",
                    data: { success: false, error: message },
                });
                setTimeout(() => process.exit(1), 200).unref();
            });
    });

    socket.on("data", (chunk: Buffer) => {
        const text = chunk.toString("utf8");
        for (const line of text.split("\n")) {
            if (!line.trim()) continue;
            let frame: { event?: string };
            try {
                frame = JSON.parse(line);
            } catch {
                continue;
            }
            if (frame.event === "cancel") {
                requestCancel();
            }
        }
    });

    socket.on("error", (error) => {
        console.error("[worker] socket error", error.message);
    });
    socket.on("close", () => {
        // Main went away; nothing more to report.
        process.exit(1);
    });
}

// Clean up on hard termination so we don't leave the disk open.
process.on("SIGTERM", () => process.exit(0));
process.on("SIGINT", () => process.exit(0));

if (require.main === module) {
    connectAndRun();
}
