/// <reference types="mdast" />
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { h } from "hastscript";
import {
	musicCacheKey,
	DEFAULT_COUNTRY,
	FALLBACK_COUNTRY,
	ID_LOOKUP_COUNTRY,
	LASTFM_API_KEY,
} from "../../scripts/lib/music-shared.mjs";

/* 音乐缓存由 gen:music 在 astro build 前生成；用 fs 读取（配置链里的 JSON import 会失败；
   不能用 new URL(..., import.meta.url)，Vite 会把它当资产发射到 dist/_astro） */
let musicCache = { version: 1, items: {} };
try {
	const cachePath = path.resolve(
		path.dirname(fileURLToPath(import.meta.url)),
		"../data/music-cache.json",
	);
	musicCache = JSON.parse(fs.readFileSync(cachePath, "utf8"));
} catch {
	// 缓存缺失时退回浏览器侧降级
}

/**
 * Music Card directive component.
 *
 * 构建期缓存（gen-music-cache.mjs 抓取 → src/data/music-cache.json）：
 *   命中缓存的卡片在构建时直接渲染成纯静态 HTML（无 fetch-waiting，访客零请求）；
 *   未命中（含抓取失败）时保留浏览器侧三级降级，作为兜底。
 *
 * Metadata fallback chain (query mode):
 *   1. iTunes primary region (default hk — CN storefront search is dead) — search
 *   2. iTunes US (en) — search
 *   3. Last.fm — track.search + track.getInfo (album.search + album.getInfo)
 * iTunes results are strictly filtered: tracks must be kind=song (music
 * videos are returned by the CN storefront and must be rejected), albums
 * must be wrapperType=collection.
 *
 * Preview audio (30s) comes from iTunes ONLY:
 *   primary region preview → US region preview. Last.fm never supplies audio.
 *
 * Auto mode (iTunes API, no auth):
 *   ::music{query="Creep"}
 *   ::music{query="Creep" artist="Radiohead"}          — narrow by artist
 *   ::music{query="晴天" album="叶惠美"}               — narrow by album
 *   ::music{query="OK Computer" type="album"}
 *   ::music{id="1440833674"}                           — exact iTunes ID (primary → US → CN, no Last.fm)
 *   ::music{query="Creep" country="us"}                — override primary store locale
 *
 * Manual mode (zero API):
 *   ::music{title="..." artist="..." cover="https://..." preview="https://..." link="https://..."}
 */
export function MusicCardComponent(properties, children) {
	if (Array.isArray(children) && children.length !== 0)
		return h("div", { class: "hidden" }, [
			'Invalid directive. ("music" directive must be leaf type)',
		]);

	const {
		query,
		id: itunesId,
		title,
		artist,
		album,
		cover,
		preview,
		link,
		type = "track",
		country = DEFAULT_COUNTRY,
	} = properties;

	if (!query && !itunesId && !title)
		return h("div", { class: "hidden" }, [
			'Music card requires "id", "query", or "title" attribute.',
		]);

	const id = `MC${Math.random().toString(36).slice(-6)}`;
	const isManual = !query && !itunesId;
	const isAlbum = type === "album";

	/* 构建期缓存命中：直接用缓存数据渲染纯静态卡片 */
	let cachedItem = null;
	if (!isManual) {
		const key = musicCacheKey(properties);
		cachedItem = (key && musicCache.items && musicCache.items[key]) || null;
	}

	const coverProps = cachedItem && cachedItem.cover
		? {
				class: "mc-cover",
				style: `background-image:url("${cachedItem.cover}")`,
			}
		: { class: "mc-cover" };
	if (cachedItem && cachedItem.cover) coverProps.style += ";background-color:transparent;";
	const coverEl = h(`div#${id}-cover`, coverProps);
	const coverWrapEl = h(
		`div#${id}-cover-wrap`,
		{
			class: `mc-cover-wrap${
				isManual || cachedItem
					? (cachedItem?.isAlbum ?? isAlbum)
						? " mc-wrap-album"
						: " mc-wrap-single"
					: ""
			}`,
		},
		[coverEl],
	);

	const titleChildren = [];
	if (isManual) {
		titleChildren.push(title || "···");
	} else if (cachedItem) {
		titleChildren.push(cachedItem.title || "");
		titleChildren.push(
			h("span", { class: "mc-type-badge" }, cachedItem.isAlbum ? "Album" : "Single"),
		);
	} else {
		titleChildren.push("···");
	}
	const titleEl = h(`div#${id}-title`, { class: "mc-title" }, titleChildren);

	const artistChildren = [];
	if (isManual) {
		artistChildren.push(artist || "");
	} else if (cachedItem) {
		artistChildren.push(cachedItem.artist || "");
		if (!cachedItem.isAlbum && cachedItem.album) {
			artistChildren.push(h("span", { class: "mc-album-ref" }, cachedItem.album));
		}
	} else {
		artistChildren.push("···");
	}
	const artistEl = h(`div#${id}-artist`, { class: "mc-artist" }, artistChildren);

	const metaText = buildMetaText(isManual, cachedItem, album);
	const metaEl = h(`div#${id}-meta`, { class: "mc-meta" }, metaText);
	const audioEl = h(`audio#${id}-audio`, { preload: "none" });

	/* 静态卡片（手动模式 / 缓存命中）的链接信息 */
	const staticLink = isManual
		? link || "#"
		: cachedItem
			? cachedItem.link || "#"
			: "#";
	const staticLfm = cachedItem && cachedItem.source === "lastfm";
	const staticTip = isManual
		? "在 Apple Music 打开"
		: staticLfm
			? "在 Last.fm 查看"
			: "在 Apple Music 打开";

	// Left action: play button (tracks only), wrapped with tooltip
	const albumFlag = cachedItem ? cachedItem.isAlbum : isAlbum;
	const leftAction =
		albumFlag
			? null
			: h("span", { class: "mc-btn-wrap" }, [
					h(
						`span#${id}-play`,
						{
							class: "mc-play",
							role: "button",
							tabindex: "0",
							"aria-label": "Play preview",
						},
						[h("span", { class: "mc-play-icon" })],
					),
					h("span", { class: "mc-btn-tip" }, "试听 30s"),
				]);

	// Apple Music / Last.fm link button (href set by JS for runtime cards), wrapped with tooltip
	const amLink = h("span", { class: "mc-btn-wrap" }, [
		h(
			`a#${id}-link`,
			{
				class: `mc-amlink no-styling${staticLfm ? " mc-lfm" : ""}`,
				href: staticLink,
				target: "_blank",
				rel: "noopener noreferrer",
				"aria-label": "Open in music service",
			},
			[h("span", { class: "mc-amlink-icon" })],
		),
		h("span", { class: "mc-btn-tip" }, staticTip),
	]);

	const card = h(
		`div#${id}-card`,
		{
			class: `card-music${isManual || cachedItem ? "" : " fetch-waiting"}`,
		},
		[
			coverWrapEl,
			h("div", { class: "mc-body" }, [titleEl, artistEl, metaEl]),
			h("div", { class: "mc-actions" }, [leftAction, amLink].filter(Boolean)),
			audioEl,
		],
	);

	const helperScript = `
if (!window._mcPlayer) {
  window._mcPlayer = function(id, previewUrl) {
    var audio = document.getElementById(id + '-audio');
    var btn   = document.getElementById(id + '-play');
    var card  = document.getElementById(id + '-card');
    if (!previewUrl || !audio || !btn) { if (btn) btn.classList.add('mc-no-preview'); return; }
    audio.src = previewUrl;
    function toggle(e) {
      e.preventDefault(); e.stopPropagation();
      document.querySelectorAll('audio[id^="MC"]').forEach(function(a) {
        if (a !== audio) { a.pause(); }
      });
      document.querySelectorAll('.card-music.is-playing').forEach(function(c) {
        if (c !== card) { c.classList.remove('is-playing'); }
      });
      if (audio.paused) { audio.play(); card.classList.add('is-playing'); }
      else { audio.pause(); card.classList.remove('is-playing'); }
    }
    btn.addEventListener('click', toggle);
    btn.addEventListener('keydown', function(e) { if (e.key === 'Enter' || e.key === ' ') toggle(e); });
    audio.addEventListener('ended', function() { card.classList.remove('is-playing'); });
  };
  document.addEventListener('swup:page:view', function() {
    document.querySelectorAll('audio[id^="MC"]').forEach(function(a) { a.pause(); });
    document.querySelectorAll('.card-music.is-playing').forEach(function(c) { c.classList.remove('is-playing'); });
  });
}`;

	const mainScript = isManual
		? buildManualScript(id, { cover, preview, link })
		: cachedItem
			? buildStaticScript(id, cachedItem)
			: itunesId
				? buildLookupScript(id, itunesId, type, country)
				: buildFetchScript(id, query, artist, album, type, country);

	const scriptEl = h(
		`script#${id}-script`,
		{ type: "text/javascript", defer: true },
		`${helperScript}\n${mainScript}`,
	);

	return h("div", { class: "mc-wrap" }, [card, scriptEl]);
}

function buildManualScript(id, { cover, preview, link }) {
	return `
(function() {
  ${cover ? `var c = document.getElementById('${id}-cover'); c.style.backgroundImage = 'url(${cover})'; c.style.backgroundColor = 'transparent';` : ""}
  ${link ? `document.getElementById('${id}-link').href = ${JSON.stringify(link)};` : ""}
  window._mcPlayer('${id}', ${preview ? JSON.stringify(preview) : "null"});
  document.getElementById('${id}-card').classList.remove('fetch-waiting');
})();`;
}

/** 构建期缓存命中：纯静态卡片，只绑定播放按钮，不发任何网络请求 */
function buildStaticScript(id, item) {
	return `
(function() {
  window._mcPlayer('${id}', ${JSON.stringify(item.preview || "")});
})();`;
}

/** 静态卡片 meta 行：genre · 曲目数 / 时长（与浏览器 applyItem 一致） */
function buildMetaText(isManual, item, manualAlbum) {
	if (isManual) return manualAlbum || "";
	if (!item) return "···";
	const meta = [];
	if (item.genre) meta.push(item.genre);
	if (item.isAlbum) {
		if (item.trackCount) meta.push(`${item.trackCount} tracks`);
	} else if (item.duration) {
		const m = Math.floor(item.duration / 60000);
		const s = Math.floor((item.duration % 60000) / 1000);
		meta.push(`${m}:${s < 10 ? "0" : ""}${s}`);
	}
	return meta.join(" · ");
}

/* ── Browser-side runtime: normalizers + fetchers (injected per auto card) ── */

function browserRuntimeSnippet() {
	return `
  var LFM_KEY = ${JSON.stringify(LASTFM_API_KEY)};
  /* Pick the largest non-placeholder Last.fm image; '' when art is missing. */
  function pickLfmImage(images) {
    var bySize = {};
    (images || []).forEach(function(im) {
      if (im && im['#text'] && im['#text'].indexOf('2a96cbd8b46e442fc41c2b86b821562f') === -1)
        bySize[im.size] = im['#text'];
    });
    var sizes = ['mega', 'extralarge', 'large', 'medium', 'small', ''];
    for (var i = 0; i < sizes.length; i++)
      if (bySize[sizes[i]]) return bySize[sizes[i]];
    return '';
  }
  function normItunes(it) {
    return {
      source: 'itunes',
      isAlbum: it.wrapperType === 'collection',
      cover: (it.artworkUrl100 || '').replace('100x100bb', '400x400bb'),
      title: it.trackName || it.collectionName || '',
      artist: it.artistName || '',
      album: it.wrapperType === 'collection' ? '' : (it.collectionName || ''),
      genre: it.primaryGenreName || '',
      duration: it.trackTimeMillis || 0,
      trackCount: it.trackCount || 0,
      link: it.trackViewUrl || it.collectionViewUrl || it.artistViewUrl || '#',
      preview: it.previewUrl || ''
    };
  }
  function normLfmTrack(t) {
    var art = t.artist ? (typeof t.artist === 'string' ? t.artist : (t.artist.name || '')) : '';
    var album = t.album || null;
    var tags = t.toptags && t.toptags.tag;
    var tag0 = Array.isArray(tags) ? (tags[0] && tags[0].name) : (tags && tags.name);
    return {
      source: 'lastfm',
      isAlbum: false,
      cover: pickLfmImage(album ? album.image : t.image),
      title: t.name || '',
      artist: art,
      album: album ? (album.title || '') : '',
      genre: tag0 || '',
      duration: parseInt(t.duration, 10) || 0,
      trackCount: 0,
      link: t.url || '#',
      preview: ''
    };
  }
  function normLfmAlbum(a) {
    var tracks = a.tracks && a.tracks.track;
    var tags = a.tags && a.tags.tag;
    var tag0 = Array.isArray(tags) ? (tags[0] && tags[0].name) : (tags && tags.name);
    return {
      source: 'lastfm',
      isAlbum: true,
      cover: pickLfmImage(a.image),
      title: a.name || '',
      artist: a.artist || '',
      album: '',
      genre: tag0 || '',
      duration: 0,
      trackCount: tracks ? (Array.isArray(tracks) ? tracks.length : 1) : 0,
      link: a.url || '#',
      preview: ''
    };
  }
  /* The CN storefront returns music-video items for musicTrack searches;
     reject everything that is not a real song/album so fallback proceeds. */
  function itunesKindOk(it, entity) {
    if (entity === 'album') return it.wrapperType === 'collection';
    return it.wrapperType === 'track' && it.kind === 'song';
  }
  function itunesSearch(term, entity, country) {
    var url = 'https://itunes.apple.com/search?media=music&entity=' + entity
      + '&limit=1&country=' + country + '&term=' + encodeURIComponent(term);
    return fetch(url)
      .then(function(r) { return r.json(); })
      .then(function(d) {
        var it = d.results && d.results[0];
        return it && itunesKindOk(it, entity) ? normItunes(it) : null;
      })
      .catch(function() { return null; });
  }
  function itunesLookup(pid, extra, country, wantAlbum) {
    var url = 'https://itunes.apple.com/lookup?id=' + pid + '&country=' + country + extra;
    return fetch(url)
      .then(function(r) { return r.json(); })
      .then(function(d) {
        var it = d.results && d.results[0];
        if (!it) return null;
        if (wantAlbum ? it.wrapperType !== 'collection' : !(it.wrapperType === 'track' && it.kind === 'song'))
          return null;
        return normItunes(it);
      })
      .catch(function() { return null; });
  }
  function lfm(params) {
    var url = 'https://ws.audioscrobbler.com/2.0/?format=json&api_key=' + LFM_KEY + params;
    return fetch(url)
      .then(function(r) { return r.json(); })
      .catch(function() { return null; });
  }
  /* Last.fm track: search for the best match, then getInfo for cover/duration/album */
  function lfmTrack(query, artist, album) {
    var p = '&method=track.search&limit=1&track=' + encodeURIComponent([query, album].filter(Boolean).join(' '));
    if (artist) p += '&artist=' + encodeURIComponent(artist);
    return lfm(p).then(function(d) {
      var mm = d && d.results && d.results.trackmatches && d.results.trackmatches.track;
      var t = Array.isArray(mm) ? mm[0] : mm;
      if (!t) return null;
      var aName = typeof t.artist === 'string' ? t.artist : (t.artist && t.artist.name) || '';
      var gi = '&method=track.getInfo&autocorrect=1&artist=' + encodeURIComponent(aName)
        + '&track=' + encodeURIComponent(t.name || '');
      return lfm(gi).then(function(info) {
        return info && info.track ? normLfmTrack(info.track) : normLfmTrack(t);
      }).catch(function() { return normLfmTrack(t); });
    }).catch(function() { return null; });
  }
  /* Last.fm album: search for the best match, then getInfo for cover/tracklist */
  function lfmAlbum(query) {
    var p = '&method=album.search&limit=1&album=' + encodeURIComponent(query);
    return lfm(p).then(function(d) {
      var mm = d && d.results && d.results.albummatches && d.results.albummatches.album;
      var a = Array.isArray(mm) ? mm[0] : mm;
      if (!a) return null;
      var gi = '&method=album.getInfo&artist=' + encodeURIComponent(a.artist || '')
        + '&album=' + encodeURIComponent(a.name || '');
      return lfm(gi).then(function(info) {
        return info && info.album ? normLfmAlbum(info.album) : normLfmAlbum(a);
      }).catch(function() { return normLfmAlbum(a); });
    }).catch(function() { return null; });
  }
`;
}

/** Shared item-render snippet injected into each auto-mode script */
function applyItemSnippet(id) {
	return `
    function applyItem(n) {
      var coverEl = document.getElementById('${id}-cover');
      if (n.cover) {
        coverEl.style.backgroundImage = 'url(' + n.cover + ')';
        coverEl.style.backgroundColor = 'transparent';
      }
      var wrap = document.getElementById('${id}-cover-wrap');
      wrap.classList.add(n.isAlbum ? 'mc-wrap-album' : 'mc-wrap-single');
      var titleEl = document.getElementById('${id}-title');
      titleEl.textContent = '';
      titleEl.appendChild(document.createTextNode(n.title));
      var badge = document.createElement('span');
      badge.className = 'mc-type-badge';
      badge.textContent = n.isAlbum ? 'Album' : 'Single';
      titleEl.appendChild(badge);
      var artistEl = document.getElementById('${id}-artist');
      artistEl.textContent = '';
      artistEl.appendChild(document.createTextNode(n.artist));
      if (!n.isAlbum && n.album) {
        var albumRef = document.createElement('span');
        albumRef.className = 'mc-album-ref';
        albumRef.textContent = n.album;
        artistEl.appendChild(albumRef);
      }
      var meta = [];
      if (n.genre) meta.push(n.genre);
      if (n.isAlbum) {
        if (n.trackCount) meta.push(n.trackCount + ' tracks');
      } else if (n.duration) {
        var m = Math.floor(n.duration / 60000);
        var s = Math.floor((n.duration % 60000) / 1000);
        meta.push(m + ':' + (s < 10 ? '0' : '') + s);
      }
      document.getElementById('${id}-meta').textContent = meta.join(' · ');
      var link = document.getElementById('${id}-link');
      link.href = n.link || '#';
      var tip = link.parentNode.querySelector('.mc-btn-tip');
      if (n.source === 'lastfm') {
        link.classList.add('mc-lfm');
        if (tip) tip.textContent = '在 Last.fm 查看';
      } else {
        link.classList.remove('mc-lfm');
        if (tip) tip.textContent = '在 Apple Music 打开';
      }
      window._mcPlayer('${id}', n.preview || null);
      document.getElementById('${id}-card').classList.remove('fetch-waiting');
    }`;
}

function failCardSnippet(id) {
	return `
    function failCard() {
      var c = document.getElementById('${id}-card');
      c.classList.remove('fetch-waiting');
      c.classList.add('fetch-error');
    }`;
}

/**
 * Query mode — three-tier fallback:
 *   metadata: iTunes primary region → iTunes US → Last.fm (any data)
 *   preview:  iTunes only, primary region → US
 */
function buildFetchScript(id, query, artist, album, type, country) {
	const isAlbum = type === "album";
	const entity = isAlbum ? "album" : "musicTrack";
	const term = [query, artist, album].filter(Boolean).join(" ");
	return `
(function() {
  ${browserRuntimeSnippet()}
  ${applyItemSnippet(id)}
  ${failCardSnippet(id)}
  var isAlbum = ${isAlbum};
  var term = ${JSON.stringify(term)};
  var query = ${JSON.stringify(query)};
  var artist = ${JSON.stringify(artist || "")};
  var album = ${JSON.stringify(album || "")};
  var primary = ${JSON.stringify(country)};
  var fallback = ${JSON.stringify(FALLBACK_COUNTRY)};
  (async function() {
    /* Tier 1 — iTunes primary region */
    var main = isAlbum
      ? await itunesSearch(term, 'album', primary)
      : await itunesSearch(term, 'musicTrack', primary);
    if (main && !isAlbum && !main.preview) {
      /* Primary hit without preview: borrow US preview, keep primary metadata */
      var usPreview = await itunesSearch(term, 'musicTrack', fallback);
      if (usPreview && usPreview.preview) main.preview = usPreview.preview;
    }
    /* Tier 2 — iTunes US (en) */
    if (!main) {
      main = isAlbum
        ? await itunesSearch(term, 'album', fallback)
        : await itunesSearch(term, 'musicTrack', fallback);
    }
    if (main) { applyItem(main); return; }
    /* Tier 3 — Last.fm (both iTunes regions exhausted, no preview possible) */
    var lfm = isAlbum ? await lfmAlbum(query) : await lfmTrack(query, artist, album);
    if (lfm) { applyItem(lfm); return; }
    failCard();
  })();
})();`;
}

/**
 * ID mode — numeric iTunes ID. Last.fm keys on MBID and cannot map a numeric
 * iTunes ID, so fallback is primary region → US → CN (CN lookup stays alive
 * and covers storefront-exclusive tracks).
 */
function buildLookupScript(id, itunesId, type, country) {
	const isAlbum = type === "album";
	const extra = isAlbum ? "&entity=song" : "";
	const countries = [country, FALLBACK_COUNTRY, ID_LOOKUP_COUNTRY]
		.filter((c, i, arr) => arr.indexOf(c) === i);
	return `
(function() {
  ${browserRuntimeSnippet()}
  ${applyItemSnippet(id)}
  ${failCardSnippet(id)}
  var isAlbum = ${isAlbum};
  var countries = ${JSON.stringify(countries)};
  (async function() {
    for (var i = 0; i < countries.length; i++) {
      var main = await itunesLookup(${JSON.stringify(itunesId)}, ${JSON.stringify(extra)}, countries[i], isAlbum);
      if (!main) continue;
      if (!isAlbum && !main.preview) {
        var borrow = ['${FALLBACK_COUNTRY}', '${DEFAULT_COUNTRY}'];
        for (var j = 0; j < borrow.length; j++) {
          if (borrow[j] === countries[i]) continue;
          var alt = await itunesLookup(${JSON.stringify(itunesId)}, '', borrow[j], false);
          if (alt && alt.preview) { main.preview = alt.preview; break; }
        }
      }
      applyItem(main);
      return;
    }
    failCard();
  })();
})();`;
}
