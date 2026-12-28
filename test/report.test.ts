import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { compare, infer } from "../src/probe/infer.ts";
import { fill, load, outputs } from "../src/probe/report.ts";

const lf = (f: string) => readFileSync(f, "utf8").replaceAll("\r\n", "\n");

test("contracts, mismatches, review list and tables are what the raw data gives", () => {
  const { files, tables } = outputs(load());
  for (const [path, text] of Object.entries(files)) assert.equal(lf(path), text, path);
  assert.equal(fill(lf("docs/probe-results.md"), tables), lf("docs/probe-results.md"));
});

test("the raw data is complete: every trial of the method, as often as it says", () => {
  const trials = load().filter((r) => r.kind === "trial"), by = Map.groupBy(trials, (t) => [t.server, t.tool, t.case, t.trial, t.trial === "U1" ? t.evidence["undo"] : ""].join("|"));
  for (const [k, rows] of by) assert.equal(rows.length, /^R[12]$/.test(rows[0]!.trial) ? 10 : 3, k);
  for (const c of infer(load()).filter((x) => x.probed)) for (const t of ["B", "D", "T", "L", "R1", "Q"]) assert.ok(trials.some((r) => r.server === c.server && r.tool === c.tool && r.trial === t), `${c.server} ${c.tool} ${t}`);
});

test("statements in the text hold", () => {
  const rows = load(), official = infer(rows).filter((c) => c.official), text = lf("docs/probe-results.md"), hint = (s: string, t: string) => rows.find((r) => r.kind === "tool" && r.server === s && r.tool === t)!;
  const claims = official.filter((c) => { const d = hint(c.server, c.tool); return d.kind === "tool" && d.annotations?.["idempotentHint"] === true; });
  assert.ok(claims.every((c) => c.duplicate_effect_on_retry_without_key === false), "1");
  assert.equal(compare(rows).filter((m) => m.official && m.kind === "safer than declared").length, 4);
  assert.ok(text.includes(`All ${claims.length} official tools`) && claims.every((c) => c.late_duplicate_changes_state === true), "2");
  assert.ok(official.every((c) => c.key_parameter === null), "3");
  assert.ok(text.includes(`${official.filter((c) => c.has_outcome_lookup === true).length} of 23 tools have one`), "4");
  assert.equal(official.filter((c) => String(c.retry_answer).includes("error")).length, 7);
  const wrong = rows.filter((r) => r.kind === "trial" && r.trial === "R2" && official.some((c) => c.server === r.server) && !r.facts["stateFits"] && !r.facts["refusedCleanly"]);
  for (const r of wrong) if (r.kind === "trial") {
    const a = r.evidence["answers"] as string[];
    if (r.tool === "edit_file") assert.ok(a.every((x) => !x.startsWith("ERROR")), "both edits reported success");
    else { assert.equal(r.tool, "git_merge"); assert.ok(a.some((x) => x.includes("the repository is unchanged"))); }
  }
  assert.ok(wrong.length > 0);
});

test("nothing in the data shows this computer", () => { assert.doesNotMatch(lf("data/probe-raw.jsonl"), /[A-Za-z]:\\\\+Users|\/Users\/|\/home\//); });
