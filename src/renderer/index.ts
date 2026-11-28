import m from 'mithril';
import './styles.css';
import { store } from './store';
import { SourceSelector } from './components/SourceSelector';
import { DriveList } from './components/DriveList';
import { FlashProgress } from './components/FlashProgress';

const App = {
  view(): m.Vnode {
    return m('div.app', [
      m('header.app__header', [
        m('h1', 'CtrlIRL Etch'),
        m('span.app__tagline', 'flash .img / .iso / .zip / .gz / .xz from disk or URL to a removable drive'),
      ]),
      m('main.app__body', [
        m(SourceSelector),
        m(DriveList),
        m(FlashProgress),
      ]),
    ]);
  },
};

// Boot the store (wires IPC telemetry + initial drive scan) and mount.
store.boot();
m.mount(document.body, App);
