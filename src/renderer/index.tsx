import m from "mithril";
import "./styles.css";
import { DriveList } from "./components/DriveList";
import { FlashProgress } from "./components/FlashProgress";
import { ArmbianReleases } from "./components/ArmbianReleases";
import { i18n, initLocalization, languages, selectLanguage } from "./i18n";
import { store } from "./store";
import logo from "../../logo-ctrlirl.png";

const App = {
    view(): m.Vnode {
        return m("div.app", [
            m("header.app__header", [
                m("img.app__logo", { src: logo, alt: "CtrlIRL" }),
                m("h1", "CtrlIRL Etch"),
                m("select.input.app__language", {
                    "aria-label": i18n.t("language"),
                    value: i18n.language,
                    onchange: (event: Event) => {
                        if (event.currentTarget instanceof HTMLSelectElement) {
                            void selectLanguage(event.currentTarget.value).catch((error) =>
                                console.error("Could not change the app language", error),
                            );
                        }
                    },
                }, languages.map(({ code, name }) =>
                    m("option", { value: code, lang: code }, name),
                )),
            ]),
            m("main.app__body", [
                m(ArmbianReleases),
                m(DriveList),
                m(FlashProgress),
            ]),
        ]);
    },
};

async function boot(): Promise<void> {
    await initLocalization();
    document.documentElement.lang = i18n.language;
    i18n.on("languageChanged", (language) => {
        document.documentElement.lang = language;
        m.redraw();
    });

    store.boot();
    m.mount(document.body, App);
}

void boot().catch((error) => console.error("Could not start the renderer", error));
