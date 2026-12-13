import { crc32 } from "node:zlib";
import type { ImageContent } from "@earendil-works/pi-ai";
import sharp from "sharp";

sharp.cache(false);

// 解码器可以容忍缺失的 PNG 尾块或额外的尾随数据。先核对外层格式，避免调用其他格式的加载器。
function validContainer(bytes: Buffer, type: string) {
  if (bytes.length < 12) return false;
  if (type === "image/jpeg") {
    return bytes.readUIntBE(0, 3) === 0xffd8ff && bytes.readUInt16BE(bytes.length - 2) === 0xffd9;
  }
  if (type === "image/webp") {
    return bytes.toString("latin1", 0, 4) === "RIFF" && bytes.readUInt32LE(4) === bytes.length - 8 &&
      bytes.toString("latin1", 8, 12) === "WEBP";
  }
  if (type !== "image/png" || bytes.readBigUInt64BE(0) !== 0x89504e470d0a1a0an) return false;
  for (let start = 8; start + 12 <= bytes.length;) {
    const size = bytes.readUInt32BE(start);
    const end = start + 8 + size;
    if (end + 4 > bytes.length || crc32(bytes.subarray(start + 4, end)) !== bytes.readUInt32BE(end)) return false;
    const name = bytes.toString("latin1", start + 4, start + 8);
    if (name === "acTL" || name === "fcTL" || name === "fdAT") return false;
    if (name === "IEND") return size === 0 && end + 4 === bytes.length;
    start = end + 4;
  }
  return false;
}

// 只在当前 Run 的内存中解码并重新编码，移除元数据和透明区域中不可见的内容。
export async function decodeImage(bytes: Buffer, type: string, signal: AbortSignal, limit: number): Promise<ImageContent | undefined> {
  signal.throwIfAborted();
  if (!validContainer(bytes, type)) return;
  const image = sharp(bytes, { limitInputPixels: 16_000_000, failOn: "warning" });
  const meta = await image.metadata();
  if ("image/" + meta.format !== type || (meta.pages ?? 1) !== 1 || Math.max(meta.width, meta.height) > 8192) return;
  signal.throwIfAborted();
  const frame = image.autoOrient().flatten({ background: "white" })
    .resize(2000, 2000, { fit: "inside", withoutEnlargement: true });
  // 照片转成无损 PNG 可能膨胀到超过传输上限。保留 PNG 的清晰文字，其他格式输出 JPEG。
  const png = type === "image/png";
  const clean = await (png ? frame.png() : frame.jpeg({ quality: 90 })).timeout({ seconds: 3 }).toBuffer();
  try {
    signal.throwIfAborted();
    if (clean.length > limit) return;
    return { type: "image", mimeType: png ? "image/png" : "image/jpeg", data: clean.toString("base64") };
  } finally {
    clean.fill(0);
  }
}
