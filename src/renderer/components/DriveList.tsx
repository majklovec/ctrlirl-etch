import m from 'mithril';
import { i18n } from '../i18n';
import { store, formatBytes, canFlash } from '../store';
import type { DriveInfo } from '../../shared/types';
import { defineComponent } from '../component';

function driveLabel(drive: DriveInfo): string {
  const parts = [drive.device];
  if (drive.description) parts.push(drive.description);
  parts.push(formatBytes(drive.size));
  return `· ${parts.join('  ·  ')}`;
}

/** One drive row: radio + identity + risk badges. */
const DriveRow = defineComponent({
  view({ attrs }: m.Vnode): m.Vnode {
    const { drive, selected, disabled } = attrs as {
      drive: DriveInfo;
      selected: boolean;
      disabled: boolean;
    };
    const cls = ['drive'];
    if (selected) cls.push('is-selected');
    if (drive.isSystem || drive.mountpoints.length > 0) cls.push('drive--danger');
    return (
      <label class={cls.join(' ')} onclick={() => store.selectDrive(drive.device)}>
        <input
          type="radio"
          name="target-drive"
          checked={selected}
          disabled={disabled}
          onchange={() => store.selectDrive(drive.device)}
        />
        <div class="drive__body">
          <div class="drive__title">{driveLabel(drive)}</div>
          <div class="drive__meta">
            <span class="muted">{drive.busType ? i18n.t('drives.bus', { type: drive.busType }) : ''}</span>
            {drive.isRemovable && <span class="badge">{i18n.t('drives.removable')}</span>}
            {drive.isSystem && <span class="badge off">{i18n.t('drives.system')}</span>}
            {drive.mountpoints.length > 0 && (
              <span class="badge warn">{i18n.t('drives.mounted', { paths: drive.mountpoints.join(', ') })}</span>
            )}
          </div>
        </div>
      </label>
    );
  },
});

/** The list of removable, non-system drives with a radio-style selection. */
export const DriveList = defineComponent({
  view(): m.Vnode {
    const { drives, selectedDrive } = store.state;
    const disabled = !canFlash(store.state);

    return (
      <div class="card">
        <div class="card-head">
          <h2>{i18n.t('drives.heading')}</h2>
        </div>
        {drives.length === 0 ? (
          <p class="muted">{i18n.t('drives.empty')}</p>
        ) : (
          <div class="drive-list">
            {drives.map((drive) => (
              <DriveRow
                key={drive.device}
                drive={drive}
                selected={drive.device === selectedDrive}
                disabled={disabled}
              />
            ))}
          </div>
        )}
      </div>
    );
  },
});
