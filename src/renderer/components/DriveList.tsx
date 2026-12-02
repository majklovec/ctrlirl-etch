import m from 'mithril';
import { i18n } from '../i18n';
import { store, formatBytes, canFlash } from '../store';
import type { DriveInfo } from '../../shared/types';

function driveLabel(drive: DriveInfo): string {
  const parts = [drive.device];
  if (drive.description) parts.push(drive.description);
  parts.push(formatBytes(drive.size));
  return `· ${parts.join('  ·  ')}`;
}

/** The list of removable, non-system drives with a radio-style selection. */
export const DriveList = {
  view(): m.Vnode {
    const { drives, selectedDrive } = store.state;
    const disabled = !canFlash(store.state);

    return m('.card', [
      m('.card-head', [m('h2', i18n.t('drives.heading'))]),
      drives.length === 0
        ? m('.muted', i18n.t('drives.empty'))
        : m('.drive-list', drives.map((drive) => {
          const selected = drive.device === selectedDrive;
          const dangerous = drive.isSystem || drive.mountpoints.length > 0;
          return m(
            'label.drive' + (selected ? ' is-selected' : '') + (dangerous ? ' drive--danger' : ''),
            {
              onclick: () => store.selectDrive(drive.device),
            },
            [
              m('input[type=radio]', {
                name: 'target-drive',
                checked: selected,
                disabled,
                onchange: () => store.selectDrive(drive.device),
              }),
              m('.drive__body', [
                m('.drive__title', driveLabel(drive)),
                m('.drive__meta', [
                  m('span.muted', drive.busType ? i18n.t('drives.bus', { type: drive.busType }) : ''),
                  drive.isRemovable ? m('span.badge', i18n.t('drives.removable')) : null,
                  drive.isSystem ? m('span.badge.off', i18n.t('drives.system')) : null,
                  drive.mountpoints.length > 0
                    ? m('span.badge.warn', i18n.t('drives.mounted', { paths: drive.mountpoints.join(', ') }))
                    : null,
                ]),
              ]),
            ],
          );
        })),
    ]);
  },
};
