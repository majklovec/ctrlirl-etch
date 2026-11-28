import { scanner, sourceDestination } from 'etcher-sdk';
import type { DriveInfo } from '../shared/types';

type ScannerAdapter = InstanceType<typeof scanner.adapters.BlockDeviceAdapter>;

const adapterOptions = {
  // Never expose the OS boot drive.
  includeSystemDrives: () => false,
  // Ignore macOS "virtual" mirrors (DMG, Time Machine, ...).
  includeVirtualDrives: () => false,
};

/**
 * Wraps etcher-sdk's BlockDeviceAdapter into a small, serialisation-friendly
 * store of drives. The adapter runs a background scan loop and emits
 * `attach`/`detach` events; we project those into plain `DriveInfo` objects
 * that are safe to ship over IPC to the renderer.
 */
class DriveScanner {
  private adapter?: ScannerAdapter;
  private drives = new Map<string, DriveInfo>();

  /** Start (idempotent) the underlying adapter scan loop. */
  start(): void {
    if (this.adapter) {
      return;
    }
    const adapter = new scanner.adapters.BlockDeviceAdapter(adapterOptions);
    adapter.on('attach', (drive: sourceDestination.BlockDevice) => {
      this.drives.set(drive.device, this.toInfo(drive));
    });
    adapter.on('detach', (drive: sourceDestination.BlockDevice | { raw: string | null; device: string | null }) => {
      const key = drive?.device ?? drive?.raw;
      if (typeof key === 'string') {
        this.drives.delete(key);
      }
    });
    adapter.on('error', (error: unknown) => {
      // Scanning failures (e.g. transient udev hiccups) are non-fatal.
      console.error('[scanner] adapter error', error);
    });
    this.adapter = adapter;
    adapter.start();
  }

  stop(): void {
    this.adapter?.stop();
    this.adapter = undefined;
    this.drives.clear();
  }

  /** Snapshot of the currently known, non-system drives. */
  getDrives(): DriveInfo[] {
    return [...this.drives.values()];
  }

  private toInfo(drive: sourceDestination.BlockDevice): DriveInfo {
    return {
      size: drive.size,
      description: drive.description,
      device: drive.device ?? '',
      raw: drive.raw ?? '',
      mountpoints: drive.mountpoints?.map((m) => m.path) ?? [],
      isSystem: drive.isSystem,
      isRemovable: (drive as unknown as { isRemovable?: boolean }).isRemovable ?? false,
      busType: (drive as unknown as { busType?: string }).busType ?? '',
    };
  }
}

export const driveScanner = new DriveScanner();
