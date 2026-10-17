/**
 * 构建期抓取音乐卡片元数据，写入 src/data/music-cache.json（随 git 提交）。
 *
 * 为什么缓存进 git（而不是 node_modules/.cache）：
 *   - iTunes / Last.fm 接口有限流，且 CN 区已失效；数据是「网络抓取」而非本地可复算
 *   - 缓存入库后，任何环境、任何访客看到的都是构建期烘焙好的静态卡片，零运行时请求
 *   - 只在首次出现新卡片时发请求；已缓存的键直接跳过
 *
 * 用法：
 *   pnpm gen:music             增量抓取（只请求新卡片）
 *   pnpm gen:music -- --refresh  强制重新抓取全部卡片
 *
 * 抓取失败不写缓存（构建产物里该卡片保留浏览器侧降级），不会让 build 挂掉。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
	parseMusicDirectiveAttrs,
	musicCacheKey,
} from "./lib/music-shared.mjs";
import { resolveMusicCard } from "./lib/music-resolve.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const CONTENT_DIR = path.join(ROOT, "src", "content");
const CACHE_FILE = path.join(ROOT, "src", "data", "music-cache.json");
const CACHE_VERSION = 1;

const refresh = process.argv.includes("--refresh");

function walk(dir) {
	const out = [];
	for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
		const p = path.join(dir, e.name);
		if (e.isDirectory()) out.push(...walk(p));
		else if (e.isFile() && e.name.endsWith(".md")) out.push(p);
	}
	return out;
}

/** 扫描全部文章里的 ::music{...} 指令，返回 Map<key, props>（自动模式，手动模式跳过） */
function collectDirectives() {
	const map = new Map();
	let manualCount = 0;
	const re = /::music\s*\{([^}]*)\}/g;
	for (const file of walk(CONTENT_DIR)) {
		const text = fs.readFileSync(file, "utf8");
		let m;
		while ((m = re.exec(text)) !== null) {
			const props = parseMusicDirectiveAttrs(m[1]);
			const key = musicCacheKey(props);
			if (!key) {
				manualCount++;
				continue;
			}
			if (!map.has(key)) map.set(key, props);
		}
	}
	return { map, manualCount };
}

function loadCache() {
	try {
		const data = JSON.parse(fs.readFileSync(CACHE_FILE, "utf8"));
		if (data && data.version === CACHE_VERSION && data.items) return data;
	} catch {
		// 不存在或损坏则重建
	}
	return { version: CACHE_VERSION, items: {} };
}

async function main() {
	const { map, manualCount } = collectDirectives();
	const cache = refresh
		? { version: CACHE_VERSION, items: {} }
		: loadCache();

	const keys = [...map.keys()];
	let hits = 0;
	let fetched = 0;
	let failed = 0;
	const failedKeys = [];

	for (let i = 0; i < keys.length; i++) {
		const key = keys[i];
		if (cache.items[key]) {
			hits++;
			continue;
		}
		process.stdout.write(
			`[${i + 1}/${keys.length}] 抓取 ${key.slice(0, 70)} ... `,
		);
		const item = await resolveMusicCard(map.get(key));
		if (item) {
			cache.items[key] = { ...item, cachedAt: new Date().toISOString() };
			fetched++;
			console.log(`✓ ${item.source} | ${item.title} - ${item.artist}`);
		} else {
			failed++;
			failedKeys.push(key);
			console.log("✗ 无结果（保留浏览器降级）");
		}
	}

	// 仅保留当前文章里仍在引用的键，避免长期堆积
	const referenced = new Set(keys);
	const pruned = Object.keys(cache.items).filter((k) => !referenced.has(k));
	pruned.forEach((k) => delete cache.items[k]);

	// 稳定排序输出
	const sorted = { version: CACHE_VERSION, items: {} };
	for (const k of Object.keys(cache.items).sort()) {
		sorted.items[k] = cache.items[k];
	}
	fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
	fs.writeFileSync(CACHE_FILE, JSON.stringify(sorted, null, "\t") + "\n", "utf8");

	console.log(
		`\n✓ 音乐卡片缓存：${keys.length} 张唯一卡片（另手动 ${manualCount} 张）` +
			`，命中 ${hits}，新抓取 ${fetched}，失败 ${failed}，清理过期 ${pruned.length}`,
	);
	if (failedKeys.length) {
		console.log("  失败卡片（将走浏览器侧降级）：");
		for (const k of failedKeys) console.log(`   - ${k}`);
	}
}

main().catch((e) => {
	console.error("gen-music-cache 失败：", e);
	process.exit(0); // 不阻断构建
});
