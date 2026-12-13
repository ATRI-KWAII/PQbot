import { readFileSync } from "node:fs";
import { createHelpHandler } from "./help.ts";

function readInput(): string {
  const path = process.argv[2] ?? new URL("../examples/replay.jsonl", import.meta.url);
  try {
    return readFileSync(path === "-" ? 0 : path, "utf8");
  } catch {
    console.error("无法读取回放文件，请提供本地 JSONL 文件或用 - 从标准输入读取。");
    process.exit(1);
  }
}

let line = 0;
const handle = createHelpHandler(sent => console.log(JSON.stringify({ line, sent })));
for (const row of readInput().split(/\r?\n/)) {
  line++;
  const json = row.trim();
  if (!json) continue;
  let event: unknown;
  try {
    event = JSON.parse(json);
  } catch {
    console.log(JSON.stringify({ line, silent: "invalid-json" }));
    continue;
  }
  const silent = handle(event);
  if (silent) console.log(JSON.stringify({ line, silent }));
}
