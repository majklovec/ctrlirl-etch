import { build, context } from 'esbuild';

const isWatch = process.argv.includes('--watch');

const common = {
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  sourcemap: true,
  logLevel: 'info',
  // Native addons + the Electron host must stay as runtime requires. esbuild
  // cannot bundle .node binaries, etcher-sdk pulls in native deps.
  external: [
    'electron',
    'etcher-sdk',
    'drivelist',
    'mountutils',
    'file-disk',
    'ronomon/direct-io',
    '@vscode/sudo-prompt',
  ],
};

// Each entry is built separately so the outputs stay requireable CJS files.
const targets = [
  { ...common, entryPoints: ['src/main/index.ts'], outfile: 'dist/main/index.js' },
  { ...common, entryPoints: ['src/main/ipc.ts'], outfile: 'dist/main/ipc.js' },
  { ...common, entryPoints: ['src/worker/flash-worker.ts'], outfile: 'dist/worker/flash-worker.js' },
  { ...common, entryPoints: ['src/preload/index.ts'], outfile: 'dist/preload/index.js' },
];

if (isWatch) {
  const contexts = await Promise.all(targets.map((t) => context(t)));
  await Promise.all(contexts.map((c) => c.watch()));
} else {
  for (const t of targets) {
    await build(t);
  }
}
