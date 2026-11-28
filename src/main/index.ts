import { app, BrowserWindow, shell } from 'electron';
import path from 'node:path';
import { driveScanner } from './scanner';
import { elevator } from './elevator';
import { registerIpc } from './ipc';

let mainWindow: BrowserWindow | null = null;

// The worker runs in a separate elevated process; it must not open its own
// windows. This guard is cheap and keeps mis-spawned windows from appearing.
app.setAppUserModelId('ctrlirl.etch');

function createWindow(): void {
  const window = new BrowserWindow({
    width: 900,
    height: 640,
    minWidth: 720,
    minHeight: 540,
    show: false,
    autoHideMenuBar: true,
    title: 'CtrlIRL Etch',
    webPreferences: {
      // Security posture: no Node in the renderer, no remote, isolated context.
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, '..', 'preload', 'index.js'),
    },
  });

  window.once('ready-to-show', () => window.show());

  // Links to http(s) in the UI open in the default browser, never in-app.
  window.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  window.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  mainWindow = window;
  window.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  registerIpc();
  // Create the window first so the UI is available even while the (potentially
  // slow/blocking on some hosts) drive scan is warming up. The renderer both
  // polls getDrives() and receives a push event the moment a drive attaches.
  createWindow();
  try {
    driveScanner.start();
  } catch (error) {
    console.error('[main] drive scanner failed to start', error);
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  elevator.dispose();
  driveScanner.stop();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', () => {
  elevator.dispose();
  driveScanner.stop();
});
