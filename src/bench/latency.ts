/** node src/bench/latency.ts   Time of three workflows without faults on each arm. One run at a time, the arms in turn. Writes data/latency.json. */
import { writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { ARMS } from "../plan/arms.ts";
import { capsFrom, hintsFrom } from "../plan/caps.ts";
import { load } from "../probe/report.ts";
import { runOne } from "./run.ts";
import { dev, heldout } from "./scenarios.ts";

const N = 15, list = [dev[0]!, heldout[0]!, heldout[1]!], rows = load(), table = capsFrom(rows), hints = hintsFrom(rows), times: Record<string, Record<string, number[]>> = {};
for (let i = 0; i < N + 1; i++) for (const s of list) for (const arm of ARMS) { const { result } = await runOne(s, arm, i, table, hints); if (result.status !== "completed") throw new Error(`${s.id} ${arm}: ${result.status}`); if (i) ((times[s.id] ??= {})[arm] ??= []).push(result.ms); }
const q = (x: number[], f: number) => [...x].sort((a, b) => a - b)[Math.min(x.length - 1, Math.ceil(f * x.length) - 1)]!;
const out = { runs: N, node: process.version, cpu: cpus()[0]!.model.trim(), platform: process.platform, ms: Object.fromEntries(Object.entries(times).map(([s, a]) => [s, Object.fromEntries(Object.entries(a).map(([arm, x]) => [arm, { p50: q(x, 0.5), p95: q(x, 0.95) }]))])) };
writeFileSync("data/latency.json", JSON.stringify(out, null, 1) + "\n");
console.log(JSON.stringify(out.ms));
