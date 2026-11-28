import { BrowserWindow, app, dialog, ipcMain } from 'electron';
import type { FlashStartPayload } from '../shared/types';
import { Ipc } from '../shared/ipc';
import { driveScanner } from './scanner';
import { elevator } from './elevator';

const IMAGE_EXTENSIONS = ['img', 'iso', 'zip', 'gz', 'xz', 'bz2'];

function isHttpUrl(source: string): boolean {
  return /^https?:\/\//i.test(source);
}

function validatePayload(payload: unknown): asserts payload is FlashStartPayload {
  if (typeof payload !== 'object' || payload === null) {
    throw new Error('Invalid flash payload');
  }
  const { source, targetDevice } = payload as FlashStartPayload;
  if (typeof source !== 'string' || source.length === 0) {
    throw new Error('A source image (file path or URL) is required');
  }
  if (!isHttpUrl(source) && !source.startsWith('/')) {
    throw new Error('The source must be an absolute path or an http(s) URL');
  }
  if (typeof targetDevice !== 'string' || targetDevice.length === 0) {
    throw new Error('A target device is required');
  }
}

/**
 * Register all ipcMain handlers. `driveScanner` and worker telemetry are wired
 * up here; the BrowserWindow's webContents receives the forwarded worker events.
 */
export function registerIpc(): void {
  ipcMain.handle(Ipc.SelectLocalImage, async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: 'Select an image to flash',
      buttonLabel: 'Use image',
      defaultPath: app.getPath('home'),
      filters: [{ name: 'Disk images', extensions: IMAGE_EXTENSIONS }],
      properties: ['openFile'],
    });
    return canceled ? null : (filePaths[0] ?? null);
  });

  ipcMain.handle(Ipc.GetDrives, () => driveScanner.getDrives());

  // Push the current drive list to every window as soon as a drive is plugged
  // in or pulled out, so the UI doesn't have to wait for its next poll.
  driveScanner.onDrivesChange(() => {
    const drives = driveScanner.getDrives();
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send(Ipc.DrivesChanged, drives);
    }
  });

  ipcMain.handle(Ipc.StartFlash, async (event, payload: unknown) => {
    validatePayload(payload);
    // `event.sender` is the WebContents that owns the renderer UI, so worker
    // telemetry is routed back to exactly this window.
    await elevator.start(payload, event.sender);
  });

  ipcMain.handle(Ipc.CancelFlash, () => {
    elevator.cancel();
  });
}
