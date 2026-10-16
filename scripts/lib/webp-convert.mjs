/**
 * Gallery 图片 WebP 转换缓存。
 *
 * 缓存位置：node_modules/.cache/gallery-webp/<key>.webp
 *   — node_modules 默认被 .gitignore 忽略，deploy 不清理，跨构建命中
 *
 * 指纹：相对路径 + mtime + size + 质量 + 版本，任一变化自动重转。
 *
 * 安全兜底：若转出的 webp 反而更大（如高压缩 jpg/avif），返回 keptOriginal，
 * 调用方保留原文件、不做替换。
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const CACHE_DIR = "node_modules/.cache/gallery-webp";
const VERSION = "1";
const QUALITY = 82;

function keyOf(srcPath, relPath) {
  const s = fs.statSync(srcPath);
  return crypto
    .createHash("sha1")
    .update(`${relPath}|${s.mtimeMs}|${s.size}|q${QUALITY}|v${VERSION}`)
    .digest("hex")
    .slice(0, 16);
}

/**
 * 转换一张图片为 WebP（命中缓存直接返回）。
 * @param {string} srcPath 源文件绝对路径
 * @param {string} relPath 相对 gallery 根的路径（如 portrait/a.png）
 * @param sharp 已 import 的 sharp 默认导出
 * @returns {Promise<{cacheFile: string|null, keptOriginal: boolean, cached: boolean, quality: number}>}
 */
export async function convertToWebpCached(srcPath, relPath, sharp) {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const key = keyOf(srcPath, relPath);
  const cacheFile = path.join(CACHE_DIR, `${key}.webp`);

  if (fs.existsSync(cacheFile)) {
    return { cacheFile, keptOriginal: false, cached: true, quality: QUALITY };
  }

  const srcSize = fs.statSync(srcPath).size;
  const buf = await sharp(srcPath)
    .rotate() // 按 EXIF 自动转正
    .webp({ quality: QUALITY, effort: 4 })
    .toBuffer();

  if (buf.length >= srcSize) {
    return { cacheFile: null, keptOriginal: true, cached: false, quality: QUALITY };
  }

  fs.writeFileSync(cacheFile, buf);
  return { cacheFile, keptOriginal: false, cached: false, quality: QUALITY };
}

export const GALLERY_CACHE_DIR = CACHE_DIR;
