/**
 * 构建后：把 gallery 转换好的 WebP 落地到 dist/gallery，并删除被替换的原图。
 *
 * 转换在 gen-gallery 阶段完成（缓存于 node_modules/.cache/gallery-webp），
 * 本脚本只做「拷贝 + 删原图 + 校验」，保证：
 *   - src/data/gallery.json 中每个 src 在 dist/gallery 都真实存在；
 *   - 已转换的非 webp 原图不会随部署上传。
 */
import fs from "node:fs";
import path from "node:path";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const distGallery = path.join(__dirname, "../dist/gallery");
const galleryJsonPath = path.join(__dirname, "../src/data/gallery.json");
const cacheDir = path.join(__dirname, "../node_modules/.cache/gallery-webp");
const manifestPath = path.join(cacheDir, "manifest.json");

if (!fs.existsSync(distGallery)) {
  console.log("[Gallery] dist/gallery 不存在，跳过");
  process.exit(0);
}
if (!fs.existsSync(manifestPath)) {
  console.log("[Gallery] 无转换 manifest，跳过");
  process.exit(0);
}

const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
let landed = 0;
let cachedHit = 0;
let removedBytes = 0;
let keptOriginal = 0;

for (const e of manifest.entries) {
  const srcPath = path.join(distGallery, e.srcRel);
  if (!fs.existsSync(srcPath)) continue; // 源图已删除/重命名（manifest 陈旧），跳过

  if (!e.cacheFile || !e.outRel) {
    // 转换后更大，保留原文件
    keptOriginal++;
    continue;
  }

  const cached = path.join(cacheDir, e.cacheFile);
  const outPath = path.join(distGallery, e.outRel);
  if (!fs.existsSync(cached)) {
    console.error(`[Gallery] 缓存文件缺失：${e.cacheFile}`);
    process.exit(1);
  }
  fs.copyFileSync(cached, outPath);
  if (e.outRel !== e.srcRel) {
    removedBytes += fs.statSync(srcPath).size;
    fs.unlinkSync(srcPath);
  }
  landed++;
}

// 校验 gallery.json 中每个 src 在 dist/gallery 都存在
const gallery = JSON.parse(fs.readFileSync(galleryJsonPath, "utf8"));
const missing = gallery.images
  .map((img) => img.src)
  .filter((src) => {
    const rel = src.replace(/^\/gallery\//, "");
    return !fs.existsSync(path.join(distGallery, rel));
  });
if (missing.length > 0) {
  console.error(`[Gallery] 以下 ${missing.length} 个图片在 dist/gallery 中缺失：`);
  missing.slice(0, 10).forEach((m) => console.error("  -", m));
  process.exit(1);
}

console.log(
  `[Gallery] 落地 ${landed} 张转换后的 WebP，删除原图 ${(removedBytes / 1048576).toFixed(1)} MB，保留原格式 ${keptOriginal} 张，共 ${gallery.images.length} 张`,
);
