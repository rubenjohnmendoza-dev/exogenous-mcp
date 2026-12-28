/** node src/probe/run.ts         all servers, saved to data/probe-raw.jsonl
 *  node src/probe/run.ts --mocks  mocks only, printed and not saved */
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { probe, sandbox } from "./harness.ts";
import { infer } from "./infer.ts";
import { MOCKS, OFFICIAL } from "./specs.ts";

const mocks = process.argv.includes("--mocks"), out = "data/probe-raw.jsonl";
if (!mocks && existsSync(out)) throw new Error(`${out} exists. A new run replaces the data, so delete it on purpose and note why in docs/probe-method.md`);
const root = sandbox(), t0 = Date.now(), rows = await probe(mocks ? MOCKS : [...OFFICIAL, ...MOCKS], root);
rmSync(root, { recursive: true, force: true, maxRetries: 40, retryDelay: 50 });
if (!mocks) writeFileSync(out, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
console.log(`${rows.filter((r) => r.kind === "trial").length} trials in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
if (mocks) console.table(infer(rows).map(({ official: _, ...c }) => c));
