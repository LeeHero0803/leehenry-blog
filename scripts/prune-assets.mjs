/**
 * 构建后清理：删除 dist/_astro 中「零引用的原始栅格图」。
 *
 * 背景：Astro 5 / Vite 会把 src 下的原始图片原样发射到 dist/_astro：
 *   - Markdown 图片：import 原图（.png/.jpg）+ getImage() 生成优化的 .webp，
 *     页面只引用 webp；
 *   - 模板组件 ImageWrapper.astro 的 import.meta.glob("../../**") 会把
 *     src 下所有文件（含未引用的散图、草稿图）全部发射一份；
 *   - 写坏的 Markdown 图片（路径含空格、原生 HTML <img>）只发射原图，
 *     页面从不引用。
 *
 * 删除规则（已验证安全）：
 *   文件名在 dist 内所有文本产物（html/xml/json/txt/js/mjs/css/svg/webmanifest/map）
 *   中零引用，即没有任何页面或脚本能够加载它 → 删除。
 *   「被引用的原图」（如直接展示的 png、JS 动态 glob 命中的图）其文件名必然
 *   出现在产物中，不会被误删。
 *
 * GIF（Astro 不优化）和 SVG 永不处理。
 */
import { readdirSync, readFileSync, statSync, unlinkSync, existsSync } from "node:fs";
import { join, extname, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const distPath = join(__dirname, "../dist");
const astroPath = join(distPath, "_astro");

const TEXT_EXT = new Set([
  ".html",
  ".xml",
  ".json",
  ".txt",
  ".js",
  ".mjs",
  ".css",
  ".svg",
  ".webmanifest",
  ".map",
]);
const PRUNE_EXT = new Set([".png", ".jpg", ".jpeg"]);

function walk(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

if (!existsSync(astroPath)) {
  console.log("[Prune] dist/_astro 不存在，跳过");
  process.exit(0);
}

// 1. 收集 dist 内全部文本产物内容
const allFiles = walk(distPath);
const textCorpus = allFiles
  .filter((f) => TEXT_EXT.has(extname(f).toLowerCase()))
  .map((f) => readFileSync(f, "utf8"))
  .join("\n");

// 2. 候选：_astro 下零引用的原始栅格图
let deleted = 0;
let kept = 0;
let freedBytes = 0;

for (const file of readdirSync(astroPath)) {
  const ext = extname(file).toLowerCase();
  if (!PRUNE_EXT.has(ext)) continue;

  if (textCorpus.includes(file)) {
    kept++;
    continue;
  }

  const full = join(astroPath, file);
  freedBytes += statSync(full).size;
  unlinkSync(full);
  deleted++;
}

console.log(
  `[Prune] 删除 ${deleted} 个零引用原始栅格图，释放 ${(freedBytes / 1048576).toFixed(1)} MB；保留 ${kept} 个被引用的原图`,
);
