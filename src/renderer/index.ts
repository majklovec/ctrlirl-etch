import m from "mithril";
import "./styles.css";
import { DriveList } from "./components/DriveList";
import { FlashProgress } from "./components/FlashProgress";
import { ArmbianReleases } from "./components/ArmbianReleases";
import { store } from "./store";
import logo from "../../logo-ctrlirl.png";

const App = {
    view(): m.Vnode {
        return m("div.app", [
            m("header.app__header", [
                m("img.app__logo", { src: logo, alt: "CtrlIRL" }),
                m("h1", "CtrlIRL Etch"),
            ]),
            m("main.app__body", [
                m(ArmbianReleases),
                m(DriveList),
                m(FlashProgress),
            ]),
        ]);
    },
};

// Boot the store (wires IPC telemetry + initial drive scan) and mount.
store.boot();
m.mount(document.body, App);
