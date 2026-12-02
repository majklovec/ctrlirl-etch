import m from 'mithril';
import { i18n } from '../i18n';
import { store, flashActive, canFlash, formatBytes, formatSpeed, formatEta } from '../store';
import type { StageProgress } from '../store';
import type { FlashProgressState, FlashStage } from '../../shared/types';
import { defineComponent } from '../component';

const clampPct = (n: number): number => Math.min(100, Math.max(0, n));

/** Canonical stage order — one quarter of the progress bar each. */
const STAGE_ORDER: FlashStage[] = ['download', 'decompressing', 'flashing', 'verifying'];

const formatPct = (pct: number): string =>
  (clampPct(pct) / 100).toLocaleString(i18n.language, { style: 'percent' });

/**
 * The flash progress bar: one track split into four colored quarters
 * (one per stage) with a label row underneath.
 */
const StagesBar = defineComponent({
  view({ attrs }: m.Vnode): m.Vnode {
    const { stages, activeStage, completed } = attrs as {
      stages: StageProgress[];
      activeStage: FlashStage | null;
      completed: boolean;
    };
    const pctOf = (stage: FlashStage): number =>
      completed ? 100 : (stages.find((s) => s.stage === stage)?.pct ?? 0);

    return (
      <div class="stages-wrap">
        <div class="stages">
          {STAGE_ORDER.map((stage) => (
            <div class="stage-quarter" key={stage}>
              <div class="stage-quarter__fill" style={{ width: `${clampPct(pctOf(stage))}%` }} />
            </div>
          ))}
        </div>
        <div class="stage-labels">
          {STAGE_ORDER.map((stage) => {
            const cls = ['stage-label'];
            if (activeStage === stage) cls.push('stage-label--active');
            else if (pctOf(stage) >= 100) cls.push('stage-label--done');
            return (
              <div class={cls.join(' ')} key={stage}>
                {i18n.t(`flash.stage.${stage}`)}
              </div>
            );
          })}
        </div>
      </div>
    );
  },
});

/** Live flash stats: written / total / speed / average / ETA. */
const StatsRow = defineComponent({
  view({ attrs }: m.Vnode): m.Vnode {
    const { progress } = attrs as { progress: FlashProgressState };
    return (
      <div class="progress__stats">
        <div class="stat">
          <div class="stat__k">{i18n.t('flash.stats.written')}</div>
          <div class="stat__v">{formatBytes(progress.position)}</div>
        </div>
        <div class="stat">
          <div class="stat__k">{i18n.t('flash.stats.total')}</div>
          <div class="stat__v">
            {progress.size !== null ? formatBytes(progress.size) : i18n.t('flash.stats.streaming')}
          </div>
        </div>
        <div class="stat">
          <div class="stat__k">{i18n.t('flash.stats.speed')}</div>
          <div class="stat__v">{formatSpeed(progress.speed)}</div>
        </div>
        <div class="stat">
          <div class="stat__k">{i18n.t('flash.stats.average')}</div>
          <div class="stat__v">{formatSpeed(progress.averageSpeed)}</div>
        </div>
        <div class="stat">
          <div class="stat__k">{i18n.t('flash.stats.eta')}</div>
          <div class="stat__v">{formatEta(progress.eta)}</div>
        </div>
      </div>
    );
  },
});

/** Progress display + the primary Flash / Cancel / retry controls. */
export const FlashProgress = defineComponent({
  view(): m.Vnode {
    const { status, progress, result, source, selectedDrive } = store.state;
    const active = flashActive(store.state);
    const ready = !!source && !!selectedDrive;

    // --- Active flash: 4-quarter bar + live stats + cancel --------------
    if (active && progress) {
      const label = i18n.t('flash.activeStage', {
        stage: i18n.t(`flash.stage.${progress.stage}`),
      });
      const pctText = progress.percentage !== null ? formatPct(progress.percentage) : null;
      return (
        <div class="card card--action">
          <h2>
            {label}
            {pctText !== null && <span class="stage-pct-live">{pctText}</span>}
          </h2>
          <StagesBar stages={store.state.stages} activeStage={progress.stage} completed={false} />
          <StatsRow progress={progress} />
          <button type="button" class="button button--danger" onclick={() => store.cancelFlash()}>
            {i18n.t('flash.cancel')}
          </button>
        </div>
      );
    }

    // --- Success: keep the finished bar + stats, only add the success line
    if (status === 'done') {
      return (
        <div class="card card--action">
          <h2>{i18n.t('flash.complete')}</h2>
          <StagesBar stages={store.state.stages} activeStage={null} completed={true} />
          {progress !== null && <StatsRow progress={progress} />}
          <p class="muted">{i18n.t('flash.verified')}</p>
          <button type="button" class="button" onclick={() => store.reset()}>
            {i18n.t('flash.again')}
          </button>
        </div>
      );
    }

    // --- Error: keep the partial bar + stats, add the failure details
    if (status === 'error' && result) {
      const cancelled = result.error?.includes('Cancelled');
      const detail = result.error === 'Cancelled by user' ? i18n.t('flash.cancelledByUser') : result.error;
      return (
        <div class="card card--action">
          <h2>{i18n.t(cancelled ? 'flash.cancelled' : 'flash.failed')}</h2>
          <StagesBar stages={store.state.stages} activeStage={null} completed={false} />
          {progress !== null && <StatsRow progress={progress} />}
          {detail && <pre class="error-box">{detail}</pre>}
          <button type="button" class="button" onclick={() => store.reset()}>
            {i18n.t('flash.again')}
          </button>
        </div>
      );
    }

    // --- Idle --------------------------------------------------------------
    return (
      <div class="card card--action">
        <h2>{i18n.t('flash.heading')}</h2>
        <p class="muted">{!ready ? i18n.t('flash.selectSourceAndDrive') : i18n.t('flash.eraseWarning')}</p>
        <button
          type="button"
          class="button button--big"
          disabled={!ready || !canFlash(store.state)}
          onclick={() => void store.startFlash()}
        >
          {i18n.t('flash.start')}
        </button>
      </div>
    );
  },
});
