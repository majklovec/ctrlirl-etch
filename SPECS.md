Below is a structured technical handoff document ready to be passed directly to the implementing AI agent. It specifies the Electron + Mithril.js architecture, privilege escalation flow, IPC contracts, and native build requirements for etcher-sdk.

Project Handoff: Cross-Platform Image Flasher (Electron + Mithril + etcher-sdk)


1. Objective & Scope

Build a cross-platform desktop application (Windows, macOS, Linux) using Electron, TypeScript, Mithril.js (UI), and etcher-sdk (flashing engine). The app must flash OS images from local files (.img, .iso, .zip, .gz, .xz) or HTTP/HTTPS URLs onto removable storage (USB drives, SD cards) with automatic verification.

2. System Architecture & Process Separation

Direct raw block-device writing requires OS-level administrator/root privileges. Never run the Electron UI/Renderer as root. Split the application into three isolated layers:
1. Renderer Process (Mithril.js UI): Unprivileged. Manages state, file/URL selection, drive selection, and renders progress via m.redraw(). Communicates strictly via contextBridge (window.electronAPI).
2. Main Process (Electron): Unprivileged. Handles native file dialogs, runs etcher-sdk drive scanning (scanner.Scanner), and spawns/manages the privileged child worker.
3. Privileged Flash Worker (Node/Electron Child Process): Elevated (root / Administrator). Executes multiWrite.decompressThenFlash and streams JSON progress events back to Main via stdout or a local IPC socket.

3. Directory Structure

text
/
├── package.json
├── electron-builder.yml
├── src/
│   ├── main/
│   │   ├── index.ts          # Electron lifecycle & BrowserWindow setup
│   │   ├── ipc.ts            # IPC handlers (dialog, scan-drives, start-flash, cancel)
│   │   ├── scanner.ts        # etcher-sdk BlockDeviceAdapter wrapper
│   │   └── elevator.ts       # OS-specific privilege escalation spawner
│   ├── worker/
│   │   └── flash-worker.ts   # Standalone entry point executed with elevated privileges
│   ├── preload/
│   │   └── index.ts          # contextBridge exposing typed API to Mithril
│   └── renderer/
│       ├── index.html
│       ├── index.ts          # Mithril m.mount() entry point
│       ├── store.ts          # Centralized reactive state object
│       └── components/
│           ├── SourceSelector.ts  # Local file picker + URL input
│           ├── DriveList.ts       # Polled/live list of non-system drives
│           └── FlashProgress.ts   # Progress bar (flashing/verifying), speed, ETA
Při použití kódu buďte obezřetní.

4. Core Implementation Specifications


A. IPC Contract (src/preload/index.ts)

Expose only these methods to the Mithril renderer:
• selectLocalImage(): Promise<string | null> — Opens dialog.showOpenDialog filtering img, iso, zip, gz, xz.
• getDrives(): Promise<DriveInfo[]> — Returns serialized scanner.adapters.BlockDeviceAdapter drives (includeSystemDrives: () => false).
• startFlash(payload: { source: string; targetDevice: string }): Promise<void> — Triggers elevated worker.
• onFlashProgress(cb: (progress: FlashProgressState) => void): void — Listens to progress updates (type: 'flashing' | 'verifying', percentage, speed, eta).
• onFlashComplete(cb: (result: { success: boolean; error?: string }) => void): void

B. Privileged Worker & Escalation (src/main/elevator.ts & src/worker/flash-worker.ts)

• Spawn Mechanism: Use @vscode/sudo-prompt (or native pkexec on Linux, osascript on macOS, PowerShell Start-Process -Verb RunAs on Windows) to launch the compiled flash-worker.js using the Electron binary with ELECTRON_RUN_AS_NODE=1.
• Worker Protocol: Pass { source, targetDevice } via CLI args or stdin. Worker instantiates either new sourceDestination.Http({ url }) or new sourceDestination.File({ path }) and runs multiWrite.decompressThenFlash({ source, destinations, verify: true, onProgress }).
• Telemetry: Worker writes newline-delimited JSON (JSON.stringify({ event: 'progress', data }) + '\n') to process.stdout. Main process parses lines and forwards them to Renderer via webContents.send.

C. Mithril.js Frontend (src/renderer/)

• Keep Mithril components pure and stateless; read from a singleton AppState in store.ts.
• CRITICAL: Because IPC callbacks (onFlashProgress) fire outside Mithril's event loop, explicitly call m.redraw() inside every IPC listener callback that mutates AppState.
• Disable all inputs (SourceSelector, DriveList) while AppState.status === 'flashing'.
• The header language selector switches the renderer between English and Czech immediately, without resetting selections or flash progress. The preference is saved locally. On first launch the renderer uses the first supported system language, falling back to English.
• Keep matching i18next keys in [the English catalog](./src/renderer/locales/en.json) and [the Czech catalog](./src/renderer/locales/cs.json). External names, paths, and raw diagnostic details are not translated.

5. Native Dependencies & Packaging Constraints

etcher-sdk relies on native C++ addons (drivelist, mountutils, usb). The implementing agent must configure the build pipeline as follows:
1. Rebuild Native Modules: Add "postinstall": "electron-builder install-app-deps" to package.json.
2. ASAR Unpacking (electron-builder.yml): Native .node binaries and the standalone flash-worker.js cannot execute properly from inside a read-only .asar archive when spawned externally. Configure:yaml
asarUnpack:
  - "**/node_modules/drivelist/**/*"
  - "**/node_modules/mountutils/**/*"
  - "**/node_modules/etcher-sdk/**/*"
  - "dist/worker/**/*"
Při použití kódu buďte obezřetní.
(Note: Ensure elevator.ts resolves the worker path using app.getAppPath().replace('app.asar', 'app.asar.unpacked') in production).
3. OS Specifics:
	• macOS: Add NSRemovableVolumesUsageDescription to Info.plist via electron-builder.yml extendInfo so TCC allows raw disk access.
	• Windows: Ensure flash-worker handles disk unmounting cleanly (built into etcher-sdk BlockDevice).

6. Agent Execution Checklist

1. Initialize TypeScript + Vite/Webpack (or esbuild for Main/Worker + Vite for Mithril Renderer).
2. Install etcher-sdk, mithril, @types/mithril, @vscode/sudo-prompt, and electron-builder.
3. Implement scanner.ts and verify non-system drive listing first.
4. Implement flash-worker.ts and test standalone via CLI (sudo ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron dist/worker/flash-worker.js ...) on a dummy USB drive before wiring to UI.
5. Build Mithril components (SourceSelector, DriveList, FlashProgress) and wire preload IPC with m.redraw().
6. Configure electron-builder.yml asarUnpack rules and verify packaged binary execution.
Would you like me to generate any of the starter files from this spec (such as package.json + electron-builder.yml or the Mithril UI components) so you can drop them straight into your repository?
