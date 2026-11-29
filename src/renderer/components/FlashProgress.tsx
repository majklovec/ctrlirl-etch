import m from 'mithril';
import { store, flashActive, canFlash, formatBytes, formatSpeed, formatEta } from '../store';
import type { FlashStage } from '../../shared/types';

const stageLabel: Record<FlashStage, string> = {
  download: 'Downloading',
  decompressing: 'Decompressing',
  flashing: 'Writing',
  verifying: 'Verifying',
};

const clampPct = (n: number): number => Math.min(100, Math.max(0, n));

/** One row in the flash phase stepper: label + its own progress bar + %/check. */
function stageRow(stage: FlashStage, pct: number, active: boolean): m.Vnode {
  const done = !active && pct >= 100;
  const cls = ['stage'];
  if (done) cls.push('stage--done');
  if (active) cls.push('stage--active');
  return m('.stage', { class: cls.join(' ') }, [
    m('.stage__name', stageLabel[stage]),
    m('.stage__track', [
      m('.stage__fill', { style: { width: `${clampPct(pct)}%` } }),
    ]),
    m('.stage__pct', done ? '✓' : `${Math.round(pct)}%`),
  ]);
}

/** Progress display + the primary Flash / Cancel / retry controls. */
export const FlashProgress = {
  view(): m.Vnode {
    const { status, progress, result, source, selectedDrive } = store.state;
    const active = flashActive(store.state);
    const ready = !!source && !!selectedDrive;

    // --- Active flash: per-stage stepper + live stats + cancel --------------
    if (active && progress) {
      const rows = store.state.stages.map((s) =>
        stageRow(s.stage, s.pct, s.stage === progress.stage),
      );
      return m('.card.card--action', [
        m('h2', `${stageLabel[progress.stage]}…`),
        m('.stages', rows),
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
      return m('.card.card--action', [
        m('h2', '✔ Flash complete'),
        m('p.muted', 'The image was written and verified successfully.'),
        m('button.button', { onclick: () => store.reset() }, 'Flash again'),
      ]);
    }

    // --- Error -------------------------------------------------------------
    if (status === 'error' && result) {
      const cancelled = result.error?.includes('Cancelled');
      return m('.card.card--action', [
        m('h2', cancelled ? 'Cancelled' : '✖ Flash failed'),
        result.error ? m('pre.error-box', result.error) : null,
        m('button.button', { onclick: () => store.reset() }, 'Flash again'),
      ]);
    }

    // --- Idle --------------------------------------------------------------
    return m('.card.card--action', [
      m('h2', '3 · Flash'),
      !ready
        ? m('p.muted', 'Select an image source and a target drive to begin.')
        : m('p.muted', 'Your data on the target drive will be permanently erased.'),
      m('button.button.button--big', {
        disabled: !ready || !canFlash(store.state),
        onclick: () => void store.startFlash(),
      }, 'Flash image'),
    ]);
  },
};
