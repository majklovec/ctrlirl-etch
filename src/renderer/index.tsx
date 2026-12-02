import m from "mithril";
import "./styles.css";
import { DriveList } from "./components/DriveList";
import { FlashProgress } from "./components/FlashProgress";
import { ArmbianReleases } from "./components/ArmbianReleases";
import { i18n, initLocalization, languages, selectLanguage } from "./i18n";
import { store } from "./store";
import { defineComponent } from "./component";
import logo from "../../logo-ctrlirl.png";

// defineComponent lets this plain object component be used in JSX and
// passed to m.mount; at runtime it stays a regular `view`-based object.
const App = defineComponent({
    view(): m.Vnode {
        return (
            <div class="app">
                <header class="app__header">
                    <img class="app__logo" src={logo} alt="CtrlIRL" />
                    <h1>CtrlIRL Etch</h1>
                    <select
                        class="input app__language"
                        aria-label={i18n.t("language")}
                        value={i18n.language}
                        onchange={(event: Event) => {
                            if (event.currentTarget instanceof HTMLSelectElement) {
                                void selectLanguage(event.currentTarget.value).catch((error) =>
                                    console.error("Could not change the app language", error),
                                );
                            }
                        }}
                    >
                        {languages.map(({ code, name }) => (
                            <option key={code} value={code} lang={code}>
                                {name}
                            </option>
                        ))}
                    </select>
                </header>
                <main class="app__body">
                    <ArmbianReleases />
                    <DriveList />
                    <FlashProgress />
                </main>
            </div>
        );
    },
});

async function boot(): Promise<void> {
    await initLocalization();
    document.documentElement.lang = i18n.language;
    i18n.on("languageChanged", (language) => {
        document.documentElement.lang = language;
        m.redraw();
    });

    store.boot();
    // `App` is a plain `view`-based object at runtime.
    m.mount(document.body, App as unknown as m.Component);
}

void boot().catch((error) => console.error("Could not start the renderer", error));
