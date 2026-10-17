/**
 * 音乐卡片的共享常量 / 指令解析 / 缓存键。
 *
 * 同时被以下两处使用，保证「抓取侧」和「渲染侧」口径一致：
 *   - scripts/gen-music-cache.mjs（构建期抓取，写 src/data/music-cache.json）
 *   - src/plugins/rehype-component-music-card.mjs（构建期渲染，命中缓存即出静态卡片）
 */

/** Last.fm public API key (read-only) */
export const LASTFM_API_KEY = "58fe3069a811c2cc73453bebe83e9dc9";

/** 第一顺位 iTunes 店面：CN 区 search 已失效（只剩 music-video），HK 区可正常返回歌曲/专辑 */
export const DEFAULT_COUNTRY = "hk";
/** 第二顺位 iTunes 店面 */
export const FALLBACK_COUNTRY = "us";
/**
 * id 模式的兜底店面：CN 区 search 已死，但 lookup?id 仍然可用（不依赖店面索引），
 * 部分大陆区独占曲目（如 HOYO-MiX）只在 CN lookup 中能查到。
 */
export const ID_LOOKUP_COUNTRY = "cn";

/** 解析 ::music{...} 指令花括号内的属性（与 micromark directive 的引号值口径一致） */
export function parseMusicDirectiveAttrs(block) {
	const props = {};
	const re = /([A-Za-z_][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s}]+))/g;
	let m;
	while ((m = re.exec(block)) !== null) {
		const raw = m[2] ?? m[3] ?? m[4] ?? "";
		props[m[1]] = decodeEntities(raw);
	}
	return props;
}

function decodeEntities(s) {
	return s
		.replace(/&quot;/g, '"')
		.replace(/&#39;/g, "'")
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&amp;/g, "&");
}

/**
 * 构建稳定缓存键（与指令写法的空格、属性顺序无关）。
 *   query 模式：q::type::country::query::artist::album
 *   id 模式：   id::type::country::id
 * 手动模式（只有 title）返回 null。
 */
export function musicCacheKey(properties) {
	const {
		query,
		id,
		artist = "",
		album = "",
		type = "track",
		country = DEFAULT_COUNTRY,
	} = properties;
	const t = (s) => (s == null ? "" : String(s).trim());
	if (id) {
		return ["id", t(type), t(country), t(id)].join("::");
	}
	if (query) {
		return ["q", t(type), t(country), t(query), t(artist), t(album)].join("::");
	}
	return null;
}
