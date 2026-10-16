/// <reference types="mdast" />
import { h } from "hastscript";

/** Last.fm public API key (read-only; used for browser-side fallback fetch) */
const LASTFM_API_KEY = "58fe3069a811c2cc73453bebe83e9dc9";
/** Second iTunes region tried when the primary region has no song */
const FALLBACK_COUNTRY = "us";

/**
 * Music Card directive component.
 *
 * Metadata fallback chain (query mode):
 *   1. iTunes primary region (default cn) — search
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
 *   ::music{id="1440833674"}                           — exact iTunes ID (primary → US, no Last.fm)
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
		country = "cn",
	} = properties;

	if (!query && !itunesId && !title)
		return h("div", { class: "hidden" }, [
			'Music card requires "id", "query", or "title" attribute.',
		]);

	const id = `MC${Math.random().toString(36).slice(-6)}`;
	const isManual = !query && !itunesId;
	const isAlbum = type === "album";

	const coverEl = h(`div#${id}-cover`, { class: "mc-cover" });
	const coverWrapEl = h(
		`div#${id}-cover-wrap`,
		{
			class: `mc-cover-wrap${isManual ? (isAlbum ? " mc-wrap-album" : " mc-wrap-single") : ""}`,
		},
		[coverEl],
	);
	const titleEl = h(
		`div#${id}-title`,
		{ class: "mc-title" },
		isManual ? title || "···" : "···",
	);
	const artistEl = h(
		`div#${id}-artist`,
		{ class: "mc-artist" },
		isManual ? artist || "" : "···",
	);
	const metaEl = h(
		`div#${id}-meta`,
		{ class: "mc-meta" },
		isManual ? album || "" : "···",
	);
	const audioEl = h(`audio#${id}-audio`, { preload: "none" });

	// Left action: play button (tracks only), wrapped with tooltip
	const leftAction =
		type === "album"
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

	// Apple Music link button (href set by JS), wrapped with tooltip
	const amLink = h("span", { class: "mc-btn-wrap" }, [
		h(
			`a#${id}-link`,
			{
				class: "mc-amlink no-styling",
				href: isManual ? link || "#" : "#",
				target: "_blank",
				rel: "noopener noreferrer",
				"aria-label": "Open in Apple Music",
			},
			[h("span", { class: "mc-amlink-icon" })],
		),
		h("span", { class: "mc-btn-tip" }, "在 Apple Music 打开"),
	]);

	const card = h(
		`div#${id}-card`,
		{ class: `card-music${isManual ? "" : " fetch-waiting"}` },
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
 * iTunes ID, so fallback is primary region → US only.
 */
function buildLookupScript(id, itunesId, type, country) {
	const isAlbum = type === "album";
	const extra = isAlbum ? "&entity=song" : "";
	return `
(function() {
  ${browserRuntimeSnippet()}
  ${applyItemSnippet(id)}
  ${failCardSnippet(id)}
  var isAlbum = ${isAlbum};
  (async function() {
    var main = await itunesLookup(${JSON.stringify(itunesId)}, ${JSON.stringify(extra)}, ${JSON.stringify(country)}, ${isAlbum});
    if (main) {
      if (!isAlbum && !main.preview) {
        var usPreview = await itunesLookup(${JSON.stringify(itunesId)}, '', ${JSON.stringify(FALLBACK_COUNTRY)}, false);
        if (usPreview && usPreview.preview) main.preview = usPreview.preview;
      }
      applyItem(main);
      return;
    }
    var us = await itunesLookup(${JSON.stringify(itunesId)}, ${JSON.stringify(extra)}, ${JSON.stringify(FALLBACK_COUNTRY)}, ${isAlbum});
    if (us) { applyItem(us); return; }
    failCard();
  })();
})();`;
}
