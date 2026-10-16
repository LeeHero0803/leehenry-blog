import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { visit } from "unist-util-visit";
import { cached } from "../../scripts/lib/image-cache.mjs";

export function rehypeImageLqip() {
	return async (tree, file) => {
		const markdownDir = file?.path ? path.dirname(file.path) : null;
		if (!markdownDir) return;

		const tasks = [];

		visit(tree, "element", (node) => {
			if (node.tagName !== "img") return;
			let src = node.properties?.src;
			if (!src) return;
			if (
				src.startsWith("http") ||
				src.startsWith("/") ||
				src.startsWith("data:")
			)
				return;

			// remark-rehype 会把链接路径做百分号编码（空格 %20、中文/· 等），
			// 解析磁盘路径前必须先解码，否则含这些字符的目录会全部 MISSING。
			try {
				src = decodeURIComponent(src);
			} catch {
				// 编码不合法时保持原值
			}

			tasks.push(async () => {
				const filePath = path.resolve(markdownDir, src);
				if (!fs.existsSync(filePath)) return;
				try {
					node.properties["data-lqip"] = await cached(
						filePath,
						"lqip",
						async () => {
							const data = await sharp(filePath)
								.resize(20, null, { withoutEnlargement: true })
								.jpeg({ quality: 60 })
								.toBuffer();
							return `data:image/jpeg;base64,${data.toString("base64")}`;
						},
					);
				} catch {
					// Unsupported format or corrupt file — skip silently
				}
			});
		});

		await Promise.all(tasks.map((t) => t()));
	};
}
