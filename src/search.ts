import { resolve4 } from "node:dns/promises";
import { get } from "node:https";
import { isIP } from "node:net";
import ipaddr from "ipaddr.js";
import type { AgentTool } from "@earendil-works/pi-agent-core";

type Page = { status: number; location?: string; body: string };
type Network = {
  resolve: (host: string) => Promise<string[]>;
  read: (url: URL, address: string, signal: AbortSignal) => Promise<Page>;
};

const network: Network = {
  resolve: resolve4,
  read(url, address, signal) {
    return new Promise((resolve, reject) => {
      // 固定已核验地址，同时保留原域名用于 Host、SNI 和证书校验。
      get(url, {
        agent: false, signal, family: 4, rejectUnauthorized: true,
        lookup: (_, __, done) => done(null, address, 4),
      }, response => {
        const status = response.statusCode;
        if (status !== 200) {
          response.destroy();
          resolve({ status: status ?? 0, location: response.headers.location, body: "" });
          return;
        }
        if (!/^(text\/(plain|html)|application\/json)(;|$)/i.test(response.headers["content-type"] ?? "")) {
          response.destroy();
          reject(new Error("不支持的内容"));
          return;
        }
        const chunks: Buffer[] = [];
        let bytes = 0;
        response.on("error", reject);
        response.on("data", (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > 512 * 1024) response.destroy(new Error("响应过大"));
          else chunks.push(chunk);
        });
        response.on("end", () => resolve({ status, body: Buffer.concat(chunks).toString() }));
      }).on("error", reject);
    });
  },
};

function publicAddress(address: string) {
  return isIP(address) === 4 && address !== "168.63.129.16" && ipaddr.parse(address).range() === "unicast";
}

export function webSearch(endpoint: string, net = network, timeoutMs = 6000) {
  return async (query: string, parent: AbortSignal, check: () => void) => {
    const signal = AbortSignal.any([parent, AbortSignal.timeout(timeoutMs)]);
    async function load(url: URL, redirects: number): Promise<{ url: string; body: string }> {
      signal.throwIfAborted();
      check();
      url.hash = "";
      const host = url.hostname;
      if (url.protocol !== "https:" || url.port || url.username || url.password || url.href.length > 400 ||
          !host.includes(".") || host.endsWith(".") || host.includes(":") ||
          /\.(local|localhost|internal|lan|home|onion)$/i.test(host)) throw new Error("地址不可用");
      const addresses = isIP(host) ? [host] : await net.resolve(host);
      const address = addresses[0];
      if (!address || !addresses.every(publicAddress)) throw new Error("非公开地址");
      signal.throwIfAborted();
      check();
      const page = await net.read(url, address, signal);
      if (page.status === 200) return { url: url.href, body: page.body };
      if (redirects && page.location && [301, 302, 303, 307, 308].includes(page.status)) {
        return load(new URL(page.location, url), redirects - 1);
      }
      throw new Error("读取失败");
    }

    async function collect() {
      const url = new URL(endpoint);
      url.search = new URLSearchParams({ q: query, format: "json" }).toString();
      const { results } = JSON.parse((await load(url, 0)).body);
      const sources = new Map<string, string>();
      if (Array.isArray(results)) {
        for (const item of results.slice(0, 4)) {
          if (typeof item?.url !== "string") continue;
          try {
            const page = await load(new URL(item.url), 2);
            const excerpt = page.body.slice(0, 32_768).replace(/<(script|style)\b[^<>]*>[\s\S]*?<\/\1>/gi, " ")
              .replace(/<[^<>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 1200);
            if (excerpt) sources.set(page.url, excerpt);
            if (sources.size === 2) break;
          } catch {
            signal.throwIfAborted();
          }
        }
      }
      return [...sources].map(([url, excerpt]) => ({ url, excerpt }));
    }

    // DNS 查询可能晚于截止时间返回。超时立即结束工具，迟到结果不能发起连接。
    return new Promise<Awaited<ReturnType<typeof collect>>>((resolve, reject) => {
      signal.throwIfAborted();
      const stop = () => reject(signal.reason);
      signal.addEventListener("abort", stop, { once: true });
      collect().then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
    });
  };
}

export type Search = { groups: Set<string>; lookup: ReturnType<typeof webSearch> };

export function searchRun(search: Search, query: string, check: () => void) {
  let started = false;
  let urls: string[] = [];
  const tool: AgentTool = {
    name: "public_search", label: "公开搜索",
    description: "需核实公开资料时调用一次。只能搜索用户指定的关键词，无参数。",
    parameters: { type: "object", properties: {}, additionalProperties: false },
    async execute(_, __, signal) {
      if (started || !signal) throw new Error("搜索不可重复");
      started = true;
      const sources = await search.lookup(query, signal, check).catch(() => []);
      urls = sources.map(s => s.url);
      const text = urls.length ? JSON.stringify(sources.map((s, i) => ({ id: i + 1, excerpt: s.excerpt }))) : "无可用来源";
      return { content: [{ type: "text", text }], details: undefined };
    },
  };
  return {
    tool,
    hasSources: () => urls.length > 0,
    format(answer?: string) {
      if (!started) return "本次未检索，无法核实公开资料。";
      if (!urls.length) return "搜索超时或没有可读取的公开来源，无法核实。";
      const invalidReference = answer && [...answer.matchAll(/\[(\d+)\]/g)]
        .some(match => !urls[Number(match[1]) - 1]);
      if (!answer || invalidReference || /https?:|www\.|:\/\//i.test(answer)) {
        return "已检索，但未能生成可核实的回答。";
      }
      return answer + "\n来源\n" + urls.map((url, i) => `[${i + 1}] ${url}`).join("\n");
    },
  };
}
