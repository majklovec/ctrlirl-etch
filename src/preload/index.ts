import { contextBridge, ipcRenderer } from 'electron';
import type {
  DriveInfo,
  ElectronAPI,
  FlashProgressState,
  FlashResult,
  FlashStartPayload,
} from '../shared/types';

// Channel names must mirror src/shared/ipc.ts. They are inlined (not imported)
// because a sandboxed preload is bundled as a self-contained CommonJS script,
// and importing application code into it is fragile across electron-builder
// packaging. Keep in sync with Ipc.
const ipcSelectLocalImage = 'etch:select-local-image';
const ipcGetDrives = 'etch:get-drives';
const ipcDrivesChanged = 'etch:drives-changed';
const ipcStartFlash = 'etch:start-flash';
const ipcCancelFlash = 'etch:cancel-flash';
const workerProgressChannel = 'worker:progress';
const workerCompleteChannel = 'worker:complete';

function subscribe(channel: string, handler: (data: unknown) => void): void {
  ipcRenderer.on(channel, (_event, data: unknown) => handler(data));
}

const api: ElectronAPI = {
  selectLocalImage: () => ipcRenderer.invoke(ipcSelectLocalImage) as Promise<string | null>,
  getDrives: () => ipcRenderer.invoke(ipcGetDrives) as Promise<DriveInfo[]>,
  onDrivesChanged: (cb) => subscribe(ipcDrivesChanged, (data) => cb(data as DriveInfo[])),
  startFlash: (payload: FlashStartPayload) => ipcRenderer.invoke(ipcStartFlash, payload) as Promise<void>,
  cancelFlash: () => {
    ipcRenderer.invoke(ipcCancelFlash);
  },
  onFlashProgress: (cb) => subscribe(workerProgressChannel, (data) => cb(data as FlashProgressState)),
  onFlashComplete: (cb) => subscribe(workerCompleteChannel, (data) => cb(data as FlashResult)),
};

contextBridge.exposeInMainWorld('electronAPI', api);
