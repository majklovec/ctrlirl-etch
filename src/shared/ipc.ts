// IPC channel names shared between main, preload and renderer. Keeping them in
// one place prevents drift between the ipcMain.handle registrations and the
// ipcRenderer calls in the contextBridge.
export const Ipc = {
  SelectLocalImage: 'etch:select-local-image',
  GetDrives: 'etch:get-drives',
  DrivesChanged: 'etch:drives-changed',
  StartFlash: 'etch:start-flash',
  CancelFlash: 'etch:cancel-flash',
  FlashProgress: 'etch:flash-progress',
  FlashComplete: 'etch:flash-complete',
} as const;

// Wire protocol between the Main process and the privileged flash worker.
// The worker runs as root/Administrator and talks back over a loopback TCP
// socket, sending newline-delimited JSON events.
export const WorkerEvents = {
  Progress: 'progress',
  Complete: 'complete',
  Log: 'log',
  Crash: 'crash',
} as const;

// Newline-delimited JSON frames the worker emits.
export interface WorkerEvent<T extends string = string, D = unknown> {
  event: T;
  data?: D;
}
