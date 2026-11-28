import m from 'mithril';
import type {
  DriveInfo,
  FlashProgressState,
  FlashResult,
  ElectronAPI,
} from '../shared/types';

type Status = 'idle' | 'flashing' | 'verifying' | 'done' | 'error';

export interface AppState {
  status: Status;
  source: string | null;
  drives: DriveInfo[];
  selectedDrive: string | null;
  progress: FlashProgressState | null;
  result: FlashResult | null;
  /** True while a modal dialog / IPC start call is in flight. */
  busy: boolean;
}

export const canFlash = (state: AppState): boolean =>
  state.status === 'idle' || state.status === 'done' || state.status === 'error';

export const flashActive = (state: AppState): boolean =>
  state.status === 'flashing' || state.status === 'verifying';

class Store {
  state: AppState = {
    status: 'idle',
    source: null,
    drives: [],
    selectedDrive: null,
    progress: null,
    result: null,
    busy: false,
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
    this.api = (window as unknown as { electronAPI?: ElectronAPI }).electronAPI ?? null;
    if (!this.api) {
      console.error('window.electronAPI is not present; preload did not load');
      return;
    }

    this.api.onFlashProgress((progress) => {
      this.state.progress = progress;
      this.state.status = progress.stage === 'verifying' ? 'verifying' : 'flashing';
      this.redraw();
    });
    this.api.onFlashComplete((result) => {
      this.state.result = result;
      this.state.status = result.success ? 'done' : 'error';
      this.state.progress = null;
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
      console.error('Failed to refresh drives', error);
    }
  }

  /** Adopt a new drive list, clearing the selection if its drive vanished. */
  private applyDrives(drives: DriveInfo[]): void {
    if (this.state.selectedDrive && !drives.some((d) => d.device === this.state.selectedDrive)) {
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
        this.state.status = 'idle';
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
    this.state.status = 'idle';
    this.redraw();
  }

  selectDrive(device: string): void {
    if (this.active) return;
    this.state.selectedDrive = this.state.selectedDrive === device ? null : device;
    this.redraw();
  }

  async startFlash(): Promise<void> {
    if (!this.api || !canFlash(this.state)) return;
    const { source, selectedDrive } = this.state;
    if (!source || !selectedDrive) return;
    this.state.status = 'flashing';
    this.state.progress = {
      stage: 'flashing',
      percentage: 0,
      position: 0,
      size: null,
      speed: 0,
      averageSpeed: 0,
      eta: null,
    };
    this.state.result = null;
    this.redraw();
    try {
      await this.api.startFlash({ source, targetDevice: selectedDrive });
    } catch (error) {
      // Escalation refused, device vanished, spawn failure, etc.
      this.state.status = 'error';
      this.state.result = { success: false, error: error instanceof Error ? error.message : String(error) };
      this.redraw();
    }
  }

  cancelFlash(): void {
    if (!this.api || !this.active) return;
    this.api.cancelFlash();
  }

  reset(): void {
    this.state.status = 'idle';
    this.state.result = null;
    this.state.progress = null;
    this.redraw();
  }
}

export const store = new Store();

// ---------------------------------------------------------------------------
// Formatting helpers.
// ---------------------------------------------------------------------------

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || Number.isNaN(bytes)) return '—';
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${UNITS[unit]}`;
}

export function formatSpeed(bytesPerSecond: number | null | undefined): string {
  if (bytesPerSecond === null || bytesPerSecond === undefined || !Number.isFinite(bytesPerSecond)) {
    return '—';
  }
  return `${formatBytes(bytesPerSecond)}/s`;
}

export function formatEta(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return '—';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return m > 0 ? `${m}m ${s.toString().padStart(2, '0')}s` : `${s}s`;
}
