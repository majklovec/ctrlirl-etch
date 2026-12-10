import m from "mithril";
import type {
    ArmbianImage,
    ArmbianRelease,
    DriveInfo,
    ElectronAPI,
    FlashProgressState,
    FlashResult,
    FlashStage,
} from "../shared/types";
import { i18n } from "./i18n";
import { playError, playSuccess } from "./sound";

type Status = "idle" | "flashing" | "verifying" | "done" | "error";

/** A flash stage in the order it was observed, with its own progress (0–100). */
export interface StageProgress {
    stage: FlashStage;
    pct: number;
}

/** Where the renderer fetches the Armbian release list from. */
const ARMBIAN_REPO = "majklovec/ctrlirl-armbian";
const ARMBIAN_RELEASES_URL = `https://api.github.com/repos/${ARMBIAN_REPO}/releases?per_page=30`;

/** Asset extensions that are flashable compressed disk images. */
const FLASHABLE_IMAGE_RE = /\.img\.(xz|gz|bz2|zip)$/i;

export interface AppState {
    status: Status;
    source: string | null;
    drives: DriveInfo[];
    selectedDrive: string | null;
    progress: FlashProgressState | null;
    /** Stages in the order observed, each with its own 0–100 progress. */
    stages: StageProgress[];
    result: FlashResult | null;
    /** True while a modal dialog / IPC start call is in flight. */
    busy: boolean;
    /** True while the Armbian release list is being fetched. */
    armbianLoading: boolean;
    /** Armbian releases, newest first, or null when nothing has loaded yet. */
    armbianReleases: ArmbianRelease[] | null;
    /** Error message if the Armbian release fetch failed. */
    armbianError: string | null;
}

export const canFlash = (state: AppState): boolean =>
    state.status === "idle" ||
    state.status === "done" ||
    state.status === "error";

export const flashActive = (state: AppState): boolean =>
    state.status === "flashing" || state.status === "verifying";

class Store {
    state: AppState = {
        status: "idle",
        source: null,
        drives: [],
        selectedDrive: null,
        progress: null,
        stages: [],
        result: null,
        busy: false,
        armbianLoading: false,
        armbianReleases: null,
        armbianError: null,
    };

    private api: ElectronAPI | null = null;
    private initialised = false;
    private drivesPoll: ReturnType<typeof setInterval> | null = null;

    /**
     * Wire the store to the exposed ElectronAPI, subscribe to worker telemetry,
     * and fire the initial drive scan. Call once before mounting.
     */
    boot(): void {
        if (this.initialised) return;
        this.initialised = true;
        this.api =
            (window as unknown as { electronAPI?: ElectronAPI }).electronAPI ??
            null;
        if (!this.api) {
            console.error(
                "window.electronAPI is not present; preload did not load",
            );
            return;
        }

        this.api.onFlashProgress((progress) => {
            this.state.progress = progress;
            this.state.status =
                progress.stage === "verifying" ? "verifying" : "flashing";
            this.trackStage(progress);
            this.redraw();
        });
        this.api.onFlashComplete((result) => {
            this.state.result = result;
            this.state.status = result.success ? "done" : "error";
            // Keep the final stage progress + telemetry so the UI can show the
            // finished bar; on success every observed stage is complete.
            if (result.success) {
                for (const stage of this.state.stages) stage.pct = 100;
                playSuccess();
            } else if (result.error !== "Cancelled by user") {
                // A user-initiated cancel is not a failure — no buzz for that.
                playError();
            }
            this.redraw();
            void this.refreshDrives();
        });

        // Main pushes the drive list the instant one attaches/detaches, so the
        // UI reacts without waiting for the next poll.
        this.api.onDrivesChanged((drives) => {
            this.applyDrives(drives);
        });
        // Safety net: poll periodically in case an attach/detach event is dropped
        // on some platforms (the adapter's scan loop is asynchronous).
        this.drivesPoll = setInterval(() => {
            void this.refreshDrives();
        }, 2500);

        void this.refreshDrives();
    }

    get active(): boolean {
        return flashActive(this.state);
    }

    redraw(): void {
        m.redraw();
    }

    // ------------------------------------------------------------------

    async refreshDrives(): Promise<void> {
        if (!this.api) return;
        try {
            const drives = await this.api.getDrives();
            this.applyDrives(drives);
        } catch (error) {
            console.error("Failed to refresh drives", error);
        }
    }

    /** Adopt a new drive list, clearing the selection if its drive vanished. */
    private applyDrives(drives: DriveInfo[]): void {
        if (
            this.state.selectedDrive &&
            !drives.some((d) => d.device === this.state.selectedDrive)
        ) {
            this.state.selectedDrive = null;
        }
        this.state.drives = drives;
        this.redraw();
    }

    async selectLocalImage(): Promise<void> {
        if (!this.api || !canFlash(this.state)) return;
        this.state.busy = true;
        this.redraw();
        try {
            const path = await this.api.selectLocalImage();
            if (path) {
                this.state.source = path;
                this.state.result = null;
                this.state.status = "idle";
            }
        } finally {
            this.state.busy = false;
            this.redraw();
        }
    }

    setUrlSource(url: string): void {
        if (!canFlash(this.state)) return;
        const trimmed = url.trim();
        if (!/^https?:\/\//i.test(trimmed)) return;
        this.state.source = trimmed;
        this.state.result = null;
        this.state.status = "idle";
        this.redraw();
    }

    /**
     * Fetch the Armbian release list from the public GitHub API. Safe to call
     * again to refresh; a call while a request is in flight is ignored.
     */
    async loadArmbianReleases(): Promise<void> {
        if (this.state.armbianLoading) return;
        this.state.armbianLoading = true;
        this.state.armbianError = null;
        this.redraw();
        try {
            const res = await fetch(ARMBIAN_RELEASES_URL, {
                headers: { Accept: "application/vnd.github+json" },
            });
            if (!res.ok) {
                throw new Error(
                    `GitHub API responded ${res.status} ${res.statusText}`.trim(),
                );
            }
            const raw: unknown = await res.json();
            this.state.armbianReleases = parseArmbianReleases(raw);
        } catch (error) {
            // Keep any previously loaded list so a transient refresh failure is
            // non-destructive; only surface the error if we have nothing to show.
            this.state.armbianError =
                error instanceof Error ? error.message : String(error);
        } finally {
            this.state.armbianLoading = false;
            this.redraw();
        }
    }

    /** Set the flash source to the chosen Armbian image's download URL. */
    selectArmbianImage(image: ArmbianImage): void {
        this.setUrlSource(image.url);
    }

    selectDrive(device: string): void {
        if (this.active) return;
        this.state.selectedDrive =
            this.state.selectedDrive === device ? null : device;
        this.redraw();
    }

    async startFlash(): Promise<void> {
        if (!this.api || !canFlash(this.state)) return;
        const { source, selectedDrive } = this.state;
        if (!source || !selectedDrive) return;
        this.state.status = "flashing";
        this.state.progress = {
            stage: "flashing",
            percentage: 0,
            position: 0,
            size: null,
            speed: 0,
            averageSpeed: 0,
            eta: null,
        };
        this.state.stages = [];
        this.state.result = null;
        this.redraw();
        try {
            await this.api.startFlash({ source, targetDevice: selectedDrive });
        } catch (error) {
            // Escalation refused, device vanished, spawn failure, etc.
            this.state.status = "error";
            this.state.result = {
                success: false,
                error: error instanceof Error ? error.message : String(error),
            };
            this.redraw();
        }
    }

    /** Record per-stage progress so the UI can show each phase with its own bar. */
    private trackStage(progress: FlashProgressState): void {
        const pct = progress.percentage ?? 0;
        const stages = this.state.stages;
        const last = stages[stages.length - 1];
        if (last && last.stage === progress.stage) {
            last.pct = pct;
            return;
        }
        // A new stage began: the previous one is finished.
        if (last) last.pct = 100;
        stages.push({ stage: progress.stage, pct });
    }

    cancelFlash(): void {
        if (!this.api || !this.active) return;
        this.api.cancelFlash();
    }

    reset(): void {
        this.state.status = "idle";
        this.state.result = null;
        this.state.progress = null;
        this.state.stages = [];
        this.redraw();
    }
}

export const store = new Store();

// ---------------------------------------------------------------------------
// Formatting helpers.
// ---------------------------------------------------------------------------

const UNITS = ["B", "KB", "MB", "GB", "TB", "PB"];

export function formatBytes(bytes: number | null | undefined): string {
    if (bytes === null || bytes === undefined || Number.isNaN(bytes))
        return "—";
    let value = bytes;
    let unit = 0;
    while (value >= 1024 && unit < UNITS.length - 1) {
        value /= 1024;
        unit += 1;
    }
    const fractionDigits = value >= 100 ? 0 : 1;
    const formatted = value.toLocaleString(i18n.language, {
        minimumFractionDigits: fractionDigits,
        maximumFractionDigits: fractionDigits,
        useGrouping: false,
    });
    return `${formatted} ${UNITS[unit]}`;
}

export function formatSpeed(bytesPerSecond: number | null | undefined): string {
    if (
        bytesPerSecond === null ||
        bytesPerSecond === undefined ||
        !Number.isFinite(bytesPerSecond)
    ) {
        return "—";
    }
    return `${formatBytes(bytesPerSecond)}/s`;
}

export function formatEta(seconds: number | null | undefined): string {
    if (
        seconds === null ||
        seconds === undefined ||
        !Number.isFinite(seconds) ||
        seconds < 0
    )
        return "—";
    const minutes = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return minutes > 0
        ? i18n.t("time.minutesAndSeconds", {
              minutes,
              seconds: s.toString().padStart(2, "0"),
          })
        : i18n.t("time.seconds", { seconds: s });
}

/**
 * Turn the raw GitHub releases payload into the compact `ArmbianRelease[]`
 * shape the UI consumes. Drops releases with no flashable image and keeps only
 * disc images (filters out `.sha` checksums and anything else).
 */
export function parseArmbianReleases(raw: unknown): ArmbianRelease[] {
    if (!Array.isArray(raw)) return [];
    const releases: ArmbianRelease[] = [];

    for (const entry of raw) {
        if (typeof entry !== "object" || entry === null) continue;
        const rel = entry as Record<string, unknown>;
        const tag = typeof rel.tag_name === "string" ? rel.tag_name : "";
        if (!tag) continue;

        const assets = Array.isArray(rel.assets)
            ? (rel.assets as Array<Record<string, unknown>>)
            : [];
        const images: ArmbianImage[] = [];
        for (const asset of assets) {
            const name = typeof asset.name === "string" ? asset.name : "";
            const url =
                typeof asset.browser_download_url === "string"
                    ? asset.browser_download_url
                    : "";
            const size = typeof asset.size === "number" ? asset.size : 0;
            if (!name || !url || !FLASHABLE_IMAGE_RE.test(name)) continue;
            images.push({
                target: /emmc/i.test(name) ? "emmc" : "sdCard",
                name,
                size,
                url,
            });
        }
        if (images.length === 0) continue;

        releases.push({
            tag,
            name: typeof rel.name === "string" ? rel.name : tag,
            publishedAt:
                typeof rel.published_at === "string" ? rel.published_at : "",
            prerelease: rel.prerelease === true,
            images,
        });
    }

    return releases;
}

/** Format an ISO timestamp as a compact local date, e.g. "28 Nov 2026". */
export function formatDate(iso: string | null | undefined): string {
    if (!iso) return "";
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleString(i18n.language, {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
    });
}
