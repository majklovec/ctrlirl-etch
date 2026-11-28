// Shared IPC contract types. These shapes cross the contextBridge boundary,
// so they must stay serializable (plain data only, no functions/classes).

export interface DriveInfo {
  /** Whole-disk size in bytes, if known. */
  size: number | null;
  /** Human readable vendor/model description. */
  description: string;
  /** Physical device path, e.g. `/dev/sdb` (Linux), `\\.\PhysicalDrive1` (Windows). */
  device: string;
  /** Raw device path used by the flashing engine. */
  raw: string;
  /** Mountpoints currently attached to the disk. */
  mountpoints: string[];
  /** Whether etcher flagged the drive as the OS boot drive. */
  isSystem: boolean;
  /** Whether the hardware reports the medium as removable (USB/SD). */
  isRemovable: boolean;
  /** Bus type reported by the OS, e.g. "usb", "ata", "scsi". */
  busType: string;
}

export type FlashStage = 'flashing' | 'verifying';

export interface FlashProgressState {
  stage: FlashStage;
  /** 0..100, or null when the total size is unknown (streaming source). */
  percentage: number | null;
  /** Bytes written so far on the active phase. */
  position: number;
  /** Total bytes for the active phase, if known. */
  size: number | null;
  /** Bytes/second measured by the engine. */
  speed: number;
  /** Average bytes/second. */
  averageSpeed: number;
  /** Estimated seconds remaining, if known. */
  eta: number | null;
}

export interface FlashStartPayload {
  /** Local file path (absolute) or an http(s) URL. */
  source: string;
  /** Device identifier (DriveInfo.device) of the target disk. */
  targetDevice: string;
}

export interface FlashResult {
  success: boolean;
  error?: string;
}

/**
 * The typed surface exposed to the Mithril renderer via contextBridge.
 * Preload implements it; the renderer consumes it as `window.electronAPI`.
 */
export interface ElectronAPI {
  selectLocalImage(): Promise<string | null>;
  getDrives(): Promise<DriveInfo[]>;
  onDrivesChanged(cb: (drives: DriveInfo[]) => void): void;
  startFlash(payload: FlashStartPayload): Promise<void>;
  cancelFlash(): void;
  onFlashProgress(cb: (progress: FlashProgressState) => void): void;
  onFlashComplete(cb: (result: FlashResult) => void): void;
}
