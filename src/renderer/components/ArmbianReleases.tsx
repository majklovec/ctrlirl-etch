// biome-ignore lint/style/useImportType: <explanation>
import m from "mithril";
import type { ArmbianImage, ArmbianRelease } from "../../shared/types";
import { defineComponent } from "../component";
import { i18n } from "../i18n";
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
const ImageRow = defineComponent({
	view({ attrs }: m.Vnode): m.Vnode {
		const { image } = attrs as { image: ArmbianImage };
		const selected = store.state.source === image.url;
		const disabled = !canFlash(store.state);
		const cls = ["release-image"];
		if (selected) cls.push("is-selected");

		return (
			<label class={cls.join(" ")}>
				<input
					type="radio"
					name="armbian-image"
					checked={selected}
					disabled={disabled}
					onchange={() => store.selectArmbianImage(image)}
				/>
				<div class="release-image__body">
					<div class="release-image__meta">
						<span class="muted release-image__name">
							{i18n.t(`releases.imageTarget.${image.target}`)}
						</span>
						<span class="size">{formatBytes(image.size)}</span>
					</div>
				</div>
			</label>
		);
	},
});

const ReleaseCard = defineComponent({
	view({ attrs }: m.Vnode): m.Vnode {
		const { release } = attrs as { release: ArmbianRelease };
		return (
			<div class="release">
				<div class="release__head">
					<div class="release__tag">{release.tag}</div>
					{release.prerelease && (
						<span class="badge warn">{i18n.t("releases.prerelease")}</span>
					)}
					<div class="release__date muted">
						{formatDate(release.publishedAt)}
					</div>
				</div>
				<div class="release-images">
					{release.images.map((image) => (
						<ImageRow key={image.name} image={image} />
					))}
				</div>
			</div>
		);
	},
});

/** The release list body: loading / error / empty / releases. */
const ReleaseListBody = defineComponent({
	view(): m.Vnode | null {
		const { armbianLoading, armbianReleases, armbianError } = store.state;

		if (armbianLoading && armbianReleases === null) {
			return <p class="muted">{i18n.t("releases.loadingList")}</p>;
		}
		if (armbianReleases === null) {
			return armbianError ? (
				<p class="muted">
					{i18n.t("releases.loadError", { error: armbianError })}{" "}
					<button
						type="button"
						class="link"
						onclick={() => void store.loadArmbianReleases()}
					>
						{i18n.t("releases.retry")}
					</button>
				</p>
			) : null;
		}
		if (armbianReleases.length === 0) {
			return <p class="muted">{i18n.t("releases.empty")}</p>;
		}
		return (
			<div class="release-list">
				{armbianReleases.slice(0, MAX_RELEASES).map((release) => (
					<ReleaseCard key={release.tag} release={release} />
				))}
			</div>
		);
	},
});

/**
 * Lists the Armbian CtrlIRL releases from GitHub and lets the user pick an
 * image (SD card or eMMC) to flash straight from the download URL — no local
 * download step needed.
 */
export const ArmbianReleases = defineComponent({
	// Load the release list once when the panel first mounts.
	oncreate() {
		void store.loadArmbianReleases();
	},

	view(): m.Vnode {
		const { armbianLoading, armbianReleases } = store.state;
		const refreshDisabled = armbianLoading || flashActive(store.state);

		return (
			<div class="card">
				<div class="card-head">
					<h2>{i18n.t("releases.heading")}</h2>
					<button
						type="button"
						class="button button--secondary"
						disabled={refreshDisabled}
						title={i18n.t("releases.refreshTitle")}
						onclick={() => void store.loadArmbianReleases()}
					>
						{i18n.t(armbianLoading ? "releases.loading" : "releases.refresh")}
					</button>
				</div>

				<ReleaseListBody />

				{armbianReleases !== null && armbianLoading && (
					<p class="muted release-refreshing">
						{i18n.t("releases.refreshing")}
					</p>
				)}
			</div>
		);
	},
});
