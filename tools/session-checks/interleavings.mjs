// Every sequence of session actions up to a depth, split over the processors.
// The ordinary tests run depth 4; this goes deeper.
//
//   npm run build && node tools/session-checks/interleavings.mjs [depth, default 5]
import { spawn } from "node:child_process";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../../packages/recipe-session/test/interleavings.mjs", import.meta.url));
const depth = process.argv[2] ?? "5";
const shards = Math.max(1, availableParallelism() - 2);
const totals = { sequences: 0, problems: 0 };
const jobs = [];
// Many small parts, because some take much longer than others.
const PARTS = 8;
for (const fault of ["none", "failed", "lost", "elsewhere", "unreadable", "unreadable-discard"]) for (let s = 0; s < PARTS; s++) jobs.push([depth, fault, s, PARTS]);
const queue = jobs.values();
await Promise.all(Array.from({ length: shards }, async () => {
  for (const args of queue) {
    const [code, out] = await new Promise((resolve) => {
      const p = spawn(process.execPath, [script, ...args.map(String)], { stdio: ["ignore", "pipe", "inherit"] });
      let text = "";
      p.stdout.on("data", (d) => (text += d));
      p.on("close", (c) => resolve([c, text]));
    });
    const m = /: (\d+) sequences, (\d+) problems/.exec(out);
    if (m) totals.sequences += Number(m[1]);
    if (code !== 0 || !m) { totals.problems += m ? Number(m[2]) : 1; console.log(out || `${args.join(" ")}: didn't finish`); }
  }
}));
console.log(`depth ${depth}: ${totals.sequences} sequences, ${totals.problems} problems`);
if (totals.problems || totals.sequences === 0) process.exitCode = 1;
