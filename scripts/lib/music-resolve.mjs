/**
 * 音乐卡片元数据解析（Node 侧），与浏览器运行时注入的降级逻辑保持同源口径：
 *
 * query 模式：
 *   1. iTunes 主店面（默认 hk）search
 *      —— 命中歌曲但无 preview 时，借 US 店面的 preview，保留主店面元数据
 *   2. iTunes US search
 *   3. Last.fm track.search + getInfo（album.search + getInfo）
 * id 模式（iTunes 数字 ID）：
 *   主店面 lookup → US lookup；无 Last.fm（Last.fm 无法按 iTunes ID 映射）
 *
 * 试听 preview 只来自 iTunes（Last.fm 不提供可播放音频）。
 * iTunes 严格过滤：track 必须 wrapperType=track && kind=song（CN 区会返回 music-video），
 * album 必须 wrapperType=collection。
 *
 * 限流：iTunes / Last.fm 各自串行 + 最小间隔，避免 403。
 */
import {
	LASTFM_API_KEY,
	DEFAULT_COUNTRY,
	FALLBACK_COUNTRY,
	ID_LOOKUP_COUNTRY,
} from "./music-shared.mjs";

const ITUNES_INTERVAL_MS = 3000;
const LFM_INTERVAL_MS = 1000;
const REQUEST_TIMEOUT_MS = 15000;
const RETRY_BACKOFF_MS = 30000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function createLimiter(intervalMs) {
	let chain = Promise.resolve();
	return (fn) => {
		const run = chain
			.then(() => sleep(intervalMs))
			.then(fn);
		chain = run.then(
			() => undefined,
			() => undefined,
		);
		return run;
	};
}
const itunesLimiter = createLimiter(ITUNES_INTERVAL_MS);
const lfmLimiter = createLimiter(LFM_INTERVAL_MS);

async function fetchJson(limiter, url) {
	for (let attempt = 0; attempt < 2; attempt++) {
		try {
			const res = await limiter(() => {
				const ctrl = new AbortController();
				const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
				return fetch(url, { signal: ctrl.signal }).finally(() =>
					clearTimeout(timer),
				);
			});
			if (res.status === 429 || res.status === 403) {
				if (attempt === 0) {
					await sleep(RETRY_BACKOFF_MS);
					continue;
				}
				return null;
			}
			if (!res.ok) return null;
			return await res.json();
		} catch {
			if (attempt === 0) {
				await sleep(5000);
				continue;
			}
			return null;
		}
	}
	return null;
}

/* ── 归一化（与浏览器 normItunes / normLfm* 字段一致） ── */

function itunesSourceLabel(country) {
	if (country === FALLBACK_COUNTRY) return "itunes-us";
	if (country === ID_LOOKUP_COUNTRY) return "itunes-cn";
	return "itunes-hk";
}

function normItunes(it, country) {
	return {
		source: itunesSourceLabel(country),
		isAlbum: it.wrapperType === "collection",
		cover: (it.artworkUrl100 || "").replace("100x100bb", "400x400bb"),
		title: it.trackName || it.collectionName || "",
		artist: it.artistName || "",
		album: it.wrapperType === "collection" ? "" : (it.collectionName || ""),
		genre: it.primaryGenreName || "",
		duration: it.trackTimeMillis || 0,
		trackCount: it.trackCount || 0,
		link: it.trackViewUrl || it.collectionViewUrl || it.artistViewUrl || "#",
		preview: it.previewUrl || "",
	};
}

function pickLfmImage(images) {
	const bySize = {};
	(images || []).forEach((im) => {
		if (
			im &&
			im["#text"] &&
			!im["#text"].includes("2a96cbd8b46e442fc41c2b86b821562f")
		)
			bySize[im.size] = im["#text"];
	});
	for (const size of ["mega", "extralarge", "large", "medium", "small", ""]) {
		if (bySize[size]) return bySize[size];
	}
	return "";
}

function normLfmTrack(t) {
	const art = t.artist
		? typeof t.artist === "string"
			? t.artist
			: t.artist.name || ""
		: "";
	const album = t.album || null;
	const tags = t.toptags && t.toptags.tag;
	const tag0 = Array.isArray(tags)
		? tags[0] && tags[0].name
		: tags && tags.name;
	return {
		source: "lastfm",
		isAlbum: false,
		cover: pickLfmImage(album ? album.image : t.image),
		title: t.name || "",
		artist: art,
		album: album ? album.title || "" : "",
		genre: tag0 || "",
		duration: parseInt(t.duration, 10) || 0,
		trackCount: 0,
		link: t.url || "#",
		preview: "",
	};
}

function normLfmAlbum(a) {
	const tracks = a.tracks && a.tracks.track;
	const tags = a.tags && a.tags.tag;
	const tag0 = Array.isArray(tags)
		? tags[0] && tags[0].name
		: tags && tags.name;
	return {
		source: "lastfm",
		isAlbum: true,
		cover: pickLfmImage(a.image),
		title: a.name || "",
		artist: a.artist || "",
		album: "",
		genre: tag0 || "",
		duration: 0,
		trackCount: tracks ? (Array.isArray(tracks) ? tracks.length : 1) : 0,
		link: a.url || "#",
		preview: "",
	};
}

/* ── iTunes / Last.fm 抓取 ── */

function itunesKindOk(it, entity) {
	if (entity === "album") return it.wrapperType === "collection";
	return it.wrapperType === "track" && it.kind === "song";
}

async function itunesSearch(term, entity, country) {
	const url =
		"https://itunes.apple.com/search?media=music&entity=" +
		entity +
		"&limit=1&country=" +
		country +
		"&term=" +
		encodeURIComponent(term);
	const d = await fetchJson(itunesLimiter, url);
	if (!d) return null;
	const it = d.results && d.results[0];
	return it && itunesKindOk(it, entity) ? normItunes(it, country) : null;
}

async function itunesLookup(pid, extra, country, wantAlbum) {
	const url =
		"https://itunes.apple.com/lookup?id=" +
		pid +
		"&country=" +
		country +
		extra;
	const d = await fetchJson(itunesLimiter, url);
	if (!d) return null;
	const it = d.results && d.results[0];
	if (!it) return null;
	if (
		wantAlbum
			? it.wrapperType !== "collection"
			: !(it.wrapperType === "track" && it.kind === "song")
	)
		return null;
	return normItunes(it, country);
}

async function lfm(params) {
	const url =
		"https://ws.audioscrobbler.com/2.0/?format=json&api_key=" +
		LASTFM_API_KEY +
		params;
	return fetchJson(lfmLimiter, url);
}

async function lfmTrack(query, artist, album) {
	const p =
		"&method=track.search&limit=1&track=" +
		encodeURIComponent([query, album].filter(Boolean).join(" ")) +
		(artist ? "&artist=" + encodeURIComponent(artist) : "");
	const d = await lfm(p);
	const mm = d && d.results && d.results.trackmatches && d.results.trackmatches.track;
	const t = Array.isArray(mm) ? mm[0] : mm;
	if (!t) return null;
	const aName =
		typeof t.artist === "string" ? t.artist : (t.artist && t.artist.name) || "";
	const gi =
		"&method=track.getInfo&autocorrect=1&artist=" +
		encodeURIComponent(aName) +
		"&track=" +
		encodeURIComponent(t.name || "");
	const info = await lfm(gi);
	return info && info.track ? normLfmTrack(info.track) : normLfmTrack(t);
}

async function lfmAlbum(query) {
	const p =
		"&method=album.search&limit=1&album=" + encodeURIComponent(query);
	const d = await lfm(p);
	const mm =
		d && d.results && d.results.albummatches && d.results.albummatches.album;
	const a = Array.isArray(mm) ? mm[0] : mm;
	if (!a) return null;
	const gi =
		"&method=album.getInfo&artist=" +
		encodeURIComponent(a.artist || "") +
		"&album=" +
		encodeURIComponent(a.name || "");
	const info = await lfm(gi);
	return info && info.album ? normLfmAlbum(info.album) : normLfmAlbum(a);
}

/* ── 对外：解析单张卡片（query / id），全部失败返回 null ── */

export async function resolveMusicCard(properties) {
	const {
		query,
		id,
		artist = "",
		album = "",
		type = "track",
		country = DEFAULT_COUNTRY,
	} = properties;
	const primary = country || DEFAULT_COUNTRY;
	const isAlbum = type === "album";

	/* id 模式：仅 iTunes，主店面 → US → CN（CN lookup 仍可用，覆盖大陆区独占曲目） */
	if (id) {
		const extra = isAlbum ? "&entity=song" : "";
		const countries = [
			primary,
			FALLBACK_COUNTRY,
			ID_LOOKUP_COUNTRY,
		].filter((c, i, arr) => arr.indexOf(c) === i);
		for (let i = 0; i < countries.length; i++) {
			const main = await itunesLookup(id, extra, countries[i], isAlbum);
			if (!main) continue;
			if (!isAlbum && !main.preview) {
				for (const other of [FALLBACK_COUNTRY, DEFAULT_COUNTRY]) {
					if (other === countries[i]) continue;
					const alt = await itunesLookup(id, "", other, false);
					if (alt && alt.preview) {
						main.preview = alt.preview;
						break;
					}
				}
			}
			return main;
		}
		return null;
	}

	/* query 模式：主店面 → US → Last.fm */
	const term = [query, artist, album].filter(Boolean).join(" ");
	const entity = isAlbum ? "album" : "musicTrack";

	let main = await itunesSearch(term, entity, primary);
	if (main && !isAlbum && !main.preview && primary !== FALLBACK_COUNTRY) {
		const usPreview = await itunesSearch(term, "musicTrack", FALLBACK_COUNTRY);
		if (usPreview && usPreview.preview) main.preview = usPreview.preview;
	}
	if (!main && primary !== FALLBACK_COUNTRY) {
		main = await itunesSearch(term, entity, FALLBACK_COUNTRY);
	}
	if (main) return main;

	try {
		return isAlbum
			? await lfmAlbum(query)
			: await lfmTrack(query, artist, album);
	} catch {
		return null;
	}
}
