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

export type FlashStage = 'download' | 'decompressing' | 'flashing' | 'verifying';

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
 * A single flashable image asset from an Armbian GitHub release (the SD-card
 * or eMMC `.img.xz`). Only flashable images are surfaced — checksum files and
 * other artefacts are filtered out.
 */
export interface ArmbianImage {
  /** Storage target this image is meant for, e.g. "SD card" or "eMMC". */
  label: string;
  /** The asset file name, e.g. `v1.3.0-Armbian_CtrlIRL_..._minimal.img.xz`. */
  name: string;
  /** Asset size in bytes. */
  size: number;
  /** Direct (redirect-free) download URL to stream while flashing. */
  url: string;
}

/** One Armbian OS release: its tag/date plus the images it ships. */
export interface ArmbianRelease {
  /** The git tag, e.g. "v1.3.0". */
  tag: string;
  /** Release name (usually identical to the tag). */
  name: string;
  /** Publish date as an ISO string. */
  publishedAt: string;
  /** True for pre-releases / betas. */
  prerelease: boolean;
  /** The flashable images bundled with this release (SD + eMMC). */
  images: ArmbianImage[];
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
