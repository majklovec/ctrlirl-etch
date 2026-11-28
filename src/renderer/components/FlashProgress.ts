import m from 'mithril';
import { store, flashActive, canFlash, formatBytes, formatSpeed, formatEta } from '../store';

const stageLabel = {
  flashing: 'Flashing…',
  verifying: 'Verifying…',
} as const;

/** Progress display + the primary Flash / Cancel / retry controls. */
export const FlashProgress = {
  view(): m.Vnode {
    const { status, progress, result, source, selectedDrive } = store.state;
    const active = flashActive(store.state);
    const ready = !!source && !!selectedDrive;

    // --- Active flash: progress bar + cancel -------------------------------
    if (active && progress) {
      const pct = progress.percentage ?? 0;
      return m('.panel.panel--action', [
        m('h2', stageLabel[progress.stage]),
        m('.progress', [
          m('.progress__bar', { style: { width: `${Math.min(100, Math.max(0, pct))}%` } }),
        ]),
        m('.progress__stats', [
          m('.stat', [m('.stat__k', 'Written'), m('.stat__v', formatBytes(progress.position))]),
          m('.stat', [
            m('.stat__k', 'Total'),
            m('.stat__v', progress.size !== null ? formatBytes(progress.size) : 'streaming'),
          ]),
          m('.stat', [m('.stat__k', 'Speed'), m('.stat__v', formatSpeed(progress.speed))]),
          m('.stat', [m('.stat__k', 'Avg'), m('.stat__v', formatSpeed(progress.averageSpeed))]),
          m('.stat', [m('.stat__k', 'ETA'), m('.stat__v', formatEta(progress.eta))]),
        ]),
        m('button.button.button--danger', { onclick: () => store.cancelFlash() }, 'Cancel'),
      ]);
    }

    // --- Success -----------------------------------------------------------
    if (status === 'done') {
      return m('.panel.panel--action', [
        m('h2', '✔ Flash complete'),
        m('p.muted', 'The image was written and verified successfully.'),
        m('button.button.button--primary', { onclick: () => store.reset() }, 'Flash again'),
      ]);
    }

    // --- Error -------------------------------------------------------------
    if (status === 'error' && result) {
      const cancelled = result.error?.includes('Cancelled');
      return m('.panel.panel--action', [
        m('h2', cancelled ? 'Cancelled' : '✖ Flash failed'),
        result.error ? m('pre.error-box', result.error) : null,
        m('button.button.button--primary', { onclick: () => store.reset() }, 'Flash again'),
      ]);
    }

    // --- Idle --------------------------------------------------------------
    return m('.panel.panel--action', [
      m('h2', '3 · Flash'),
      !ready
        ? m('p.muted', 'Select an image source and a target drive to begin.')
        : m('p.muted', 'Your data on the target drive will be permanently erased.'),
      m('button.button.button--primary.button--big', {
        disabled: !ready || !canFlash(store.state),
        onclick: () => void store.startFlash(),
      }, 'Flash image'),
    ]);
  },
};
