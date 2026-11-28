import m from 'mithril';
import { store, canFlash } from '../store';

interface Drafts {
  urlText: string;
}

/** Source pickers: a local-image chooser and an http(s) URL field. */
export const SourceSelector = {
  state: (): Drafts => ({ urlText: '' }),

  view(vnode: m.Vnode<{}, Drafts>): m.Vnode {
    const disabled = !canFlash(store.state);
    const { source } = store.state;

    return m('.panel', [
      m('.panel__title', '1 · Image source'),
      m('.source', [
        m('.source__row', [
          m('.source__file', [
            m('.muted', source ? 'Selected image' : 'No image selected'),
            typeof source === 'string' && /^https?:\/\//i.test(source)
              ? m('code.source__path', source)
              : m('code.source__path', source ?? '—'),
          ]),
          m('button.button.button--primary', {
            class: store.state.busy ? 'is-busy' : '',
            disabled: disabled || store.state.busy,
            onclick: () => void store.selectLocalImage(),
          }, store.state.busy ? 'Opening…' : 'Choose file…'),
        ]),
        m('.source__row', [
          m('input.input[type=text]', {
            value: vnode.state.urlText,
            placeholder: '…or paste an image URL (https://…)',
            disabled: !canFlash(store.state),
            oninput: (e: Event) => {
              vnode.state.urlText = (e.target as HTMLInputElement).value;
            },
            onkeydown: (e: Event) => {
              if ((e as KeyboardEvent).key === 'Enter') {
                store.setUrlSource(vnode.state.urlText);
                vnode.state.urlText = '';
              }
            },
          }),
        ]),
      ]),
    ]);
  },
};
