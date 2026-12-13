import { randomInt } from "node:crypto";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";

// 目录声明不能证明当前账号和端点真的会处理图片。启动时只用随机合成图验证一次。
async function challenge() {
  const { default: sharp } = await import("sharp");
  const palette = [
    ["红", 255, 0, 0], ["绿", 0, 255, 0], ["蓝", 0, 0, 255], ["黄", 255, 255, 0],
  ] as const;
  const pixels: number[] = [];
  let answer = "";
  for (let i = 0; i < 8; i++) {
    const [name, r, g, b] = palette[randomInt(palette.length)]!;
    answer += name;
    pixels.push(255, 255, 255, r, g, b, r, g, b, r, g, b, 255, 255, 255);
  }
  const png = await sharp(Buffer.from(pixels), { raw: { width: 40, height: 1, channels: 3 } })
    .resize(800, 80, { fit: "fill", kernel: "nearest" }).png().toBuffer();
  return { answer, data: png.toString("base64") };
}

export async function verifyVision(
  name: string, apiKey: string, groups: Set<string>, shutdown?: AbortSignal, baseUrl?: string,
) {
  const separator = name.indexOf("/");
  if (!apiKey || !groups.size || separator < 1) return;
  const models = builtinModels();
  const entry = models.getModel(name.slice(0, separator), name.slice(separator + 1));
  if (!entry?.input.includes("image") || !entry.input.includes("text") || !entry.baseUrl.startsWith("https://")) return;
  const model = baseUrl ? { ...entry, baseUrl } : entry;
  const timeout = AbortSignal.timeout(10_000);
  const signal = shutdown ? AbortSignal.any([shutdown, timeout]) : timeout;
  try {
    const { answer, data } = await challenge();
    signal.throwIfAborted();
    const result = await models.completeSimple(model, { messages: [{
      role: "user", timestamp: 0, content: [
        { type: "text", text: "按从左到右顺序报告八个色块的颜色。只回复八个连续汉字，每个字选自红绿蓝黄。忽略白色间隔。" },
        { type: "image", mimeType: "image/png", data },
      ],
    }] }, { apiKey, signal, maxRetries: 0, cacheRetention: "none", maxTokens: 128 });
    if (signal.aborted || result.stopReason !== "stop" ||
        result.content.filter(c => c.type === "text").map(c => c.text).join("").trim() !== answer) return;
    return { model, apiKey, groups, stream: models.streamSimple.bind(models) };
  } catch {
    // 无法验证时保持关闭。提供方错误中可能带有凭证或请求正文。
    return;
  }
}
