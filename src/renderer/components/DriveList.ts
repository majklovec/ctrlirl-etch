import m from 'mithril';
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

    return m('.panel', [
      m('.panel__title', '2 · Target drive'),
      drives.length === 0
        ? m('.muted', 'No removable drives detected. Plug in a USB stick and it will appear here.')
        : m('.drive-list', drives.map((drive) => {
          const selected = drive.device === selectedDrive;
          const dangerous = drive.isSystem || drive.mountpoints.length > 0;
          return m(
            'label.drive' + (selected ? ' drive--selected' : '') + (dangerous ? ' drive--danger' : ''),
            {
              onclick: () => store.selectDrive(drive.device),
              class: `${selected ? 'is-selected' : ''}`,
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
                  m('span.muted', drive.busType ? `bus: ${drive.busType}` : ''),
                  drive.isRemovable ? m('span.tag', 'removable') : null,
                  drive.isSystem ? m('span.tag.tag--danger', 'system') : null,
                  drive.mountpoints.length > 0
                    ? m('span.tag.tag--warn', `mounted: ${drive.mountpoints.join(', ')}`)
                    : null,
                ]),
              ]),
            ],
          );
        })),
    ]);
  },
};
