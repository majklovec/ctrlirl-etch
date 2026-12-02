import m from 'mithril';
import { i18n } from '../i18n';
import { store, flashActive, canFlash, formatBytes, formatSpeed, formatEta } from '../store';
import type { FlashStage } from '../../shared/types';

const clampPct = (n: number): number => Math.min(100, Math.max(0, n));

/** One row in the flash phase stepper: label + its own progress bar + %/check. */
function stageRow(stage: FlashStage, pct: number, active: boolean): m.Vnode {
  const done = !active && pct >= 100;
  const cls = ['stage'];
  if (done) cls.push('stage--done');
  if (active) cls.push('stage--active');
  return m('.stage', { class: cls.join(' ') }, [
    m('.stage__name', i18n.t(`flash.stage.${stage}`)),
    m('.stage__track', [
      m('.stage__fill', { style: { width: `${clampPct(pct)}%` } }),
    ]),
    m('.stage__pct', done ? '✓' : (pct / 100).toLocaleString(i18n.language, { style: 'percent' })),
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
        m('h2', i18n.t('flash.activeStage', { stage: i18n.t(`flash.stage.${progress.stage}`) })),
        m('.stages', rows),
        m('.progress__stats', [
          m('.stat', [m('.stat__k', i18n.t('flash.stats.written')), m('.stat__v', formatBytes(progress.position))]),
          m('.stat', [
            m('.stat__k', i18n.t('flash.stats.total')),
            m('.stat__v', progress.size !== null ? formatBytes(progress.size) : i18n.t('flash.stats.streaming')),
          ]),
          m('.stat', [m('.stat__k', i18n.t('flash.stats.speed')), m('.stat__v', formatSpeed(progress.speed))]),
          m('.stat', [m('.stat__k', i18n.t('flash.stats.average')), m('.stat__v', formatSpeed(progress.averageSpeed))]),
          m('.stat', [m('.stat__k', i18n.t('flash.stats.eta')), m('.stat__v', formatEta(progress.eta))]),
        ]),
        m('button.button.button--danger', { onclick: () => store.cancelFlash() }, i18n.t('flash.cancel')),
      ]);
    }

    // --- Success -----------------------------------------------------------
    if (status === 'done') {
      return m('.card.card--action', [
        m('h2', i18n.t('flash.complete')),
        m('p.muted', i18n.t('flash.verified')),
        m('button.button', { onclick: () => store.reset() }, i18n.t('flash.again')),
      ]);
    }

    // --- Error -------------------------------------------------------------
    if (status === 'error' && result) {
      const cancelled = result.error?.includes('Cancelled');
      const detail = result.error === 'Cancelled by user' ? i18n.t('flash.cancelledByUser') : result.error;
      return m('.card.card--action', [
        m('h2', i18n.t(cancelled ? 'flash.cancelled' : 'flash.failed')),
        detail ? m('pre.error-box', detail) : null,
        m('button.button', { onclick: () => store.reset() }, i18n.t('flash.again')),
      ]);
    }

    // --- Idle --------------------------------------------------------------
    return m('.card.card--action', [
      m('h2', i18n.t('flash.heading')),
      !ready
        ? m('p.muted', i18n.t('flash.selectSourceAndDrive'))
        : m('p.muted', i18n.t('flash.eraseWarning')),
      m('button.button.button--big', {
        disabled: !ready || !canFlash(store.state),
        onclick: () => void store.startFlash(),
      }, i18n.t('flash.start')),
    ]);
  },
};
