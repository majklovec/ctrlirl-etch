import m from "mithril";
import type { ArmbianImage, ArmbianRelease } from "../../shared/types";
import {
    canFlash,
    flashActive,
    formatBytes,
    formatDate,
    store,
} from "../store";

/** Only the most recent releases are shown (releases are stored newest-first). */
const MAX_RELEASES = 3;

/** One selectable image row: label, size and the "Use" action. */
function ImageRow({ image }: { image: ArmbianImage }) {
    const selected = store.state.source === image.url;
    const disabled = !canFlash(store.state);

    return m("label.release-image" + (selected ? " is-selected" : ""), [
        m("input[type=radio]", {
            name: "armbian-image",
            checked: selected,
            disabled,
            onchange: () => store.selectArmbianImage(image),
        }),
        m(".release-image__body", [
            m(".release-image__title", [m("span.badge", image.label)]),
            m(".release-image__meta", [
                m("span.muted.release-image__name", image.name),
                m("span", formatBytes(image.size)),
            ]),
        ]),
    ]);
}

function ReleaseCard({ release }: { release: ArmbianRelease }) {
    return m(".release", [
        m(".release__head", [
            m(".release__tag", release.tag),
            release.prerelease ? m("span.badge.warn", "prerelease") : null,
            m(".release__date.muted", formatDate(release.publishedAt)),
        ]),
        m(
            ".release-images",
            release.images.map((image) => ImageRow({ image })),
        ),
    ]);
}

/**
 * Lists the Armbian CtrlIRL releases from GitHub and lets the user pick an
 * image (SD card or eMMC) to flash straight from the download URL — no local
 * download step needed.
 */
export const ArmbianReleases = {
    oncreate() {
        // Load the release list once when the panel first mounts.
        void store.loadArmbianReleases();
    },

    view(): m.Vnode {
        const { armbianLoading, armbianReleases, armbianError } = store.state;
        const refreshDisabled = armbianLoading || flashActive(store.state);

        return m(".card", [
            m(".card-head", [
                m("h2", "1 · Armbian releases"),
                m(
                    "button.button.button--secondary",
                    {
                        disabled: refreshDisabled,
                        title: "Refresh release list",
                        onclick: () => void store.loadArmbianReleases(),
                    },
                    armbianLoading ? "Loading…" : "Refresh",
                ),
            ]),

            armbianLoading && armbianReleases === null
                ? m("p.muted", "Loading Armbian releases…")
                : armbianReleases === null && armbianError
                  ? m("p.muted", [
                        "Could not load Armbian releases: ",
                        m("span", armbianError),
                        " ",
                        m(
                            "button.link",
                            { onclick: () => void store.loadArmbianReleases() },
                            "Try again",
                        ),
                    ])
                  : armbianReleases === null
                    ? null
                    : armbianReleases.length === 0
                      ? m("p.muted", "No releases found with flashable images.")
                      : m(
                            ".release-list",
                            armbianReleases
                                .slice(0, MAX_RELEASES)
                                .map((release) => ReleaseCard({ release })),
                        ),

            armbianReleases !== null && armbianLoading
                ? m("p.muted.release-refreshing", "Refreshing…")
                : null,
        ]);
    },
};
