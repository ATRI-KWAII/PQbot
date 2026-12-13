import { readFileSync } from "node:fs";
import { createAccess } from "./owner.ts";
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
const bindingPath = process.argv[3];
let probes = 0;
const handle = createHelpHandler(
  (sent, redact) => {
    const output = bindingPath || redact
      ? { target: { scene: sent.target.scene }, text: sent.text }
      : sent;
    console.log(JSON.stringify({ line, sent: output }));
  },
  createAccess(bindingPath),
  () => console.log(JSON.stringify({ line, probes: ++probes })),
);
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
