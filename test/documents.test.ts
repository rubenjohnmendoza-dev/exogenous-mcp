import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { TRIALS } from "../src/bench/run.ts";
import { results } from "../src/bench/report.ts";
import * as sets from "../src/bench/scenarios.ts";
import { OPERATORS } from "../src/plan/repair.ts";
import { infer } from "../src/probe/infer.ts";
import { load } from "../src/probe/report.ts";

const lf = (f: string) => readFileSync(f, "utf8").replaceAll("\r\n", "\n"), json = (f: string) => JSON.parse(lf(f));
const README = lf("README.md"), CASE = lf("case-studies/05-exogenous-safe-mcp.md"), GUIDE = lf("docs/handover-guide.md"), DEMO = lf("docs/demo-script.md");
const says = (doc: string, text: string) => assert.ok(doc.includes(text), `not in the document: ${text}`);

test("the numbers in the README, case study, guide and demo script are what the raw data gives", () => {
  const formal = json("formal/results.json"), safe = formal.safe as { distinct: number; passed: boolean }[], total = safe.reduce((n, r) => n + r.distinct, 0).toLocaleString("en");
  assert.ok(safe.length === 4 && safe.every((r) => r.passed));
  for (const d of [README, CASE]) says(d, `four large runs, with ${total} distinct states together`);
  says(CASE, `The largest had ${Math.max(...safe.map((r) => r.distinct)).toLocaleString("en")}`);
  const caught = formal.sabotaged.filter((r: { caught: boolean; control_passes: boolean }) => r.caught && r.control_passes).length;
  says(README, `${caught} versions that I broke on purpose`); says(CASE, `${caught} of ${formal.sabotaged.length} versions broken on purpose`);
  const orders = formal.orders as { visible: string[]; safe: boolean }[], both = orders.filter((o) => o.visible.length === 2);
  assert.ok(both.length === 6 && both.every((o) => !o.safe));

  const rows = load(), official = infer(rows).filter((c) => c.official), of = (f: (c: (typeof official)[number]) => boolean) => `${official.filter(f).length} of ${official.length}`, trials = rows.filter((r) => r.kind === "trial");
  for (const d of [README, CASE]) says(d, `${trials.length.toLocaleString("en")} trials`);
  says(README, `**${of((c) => c.key_parameter !== null)}** accept`); says(README, `${of((c) => c.has_outcome_lookup === true)} have a lookup`); says(README, `**${of((c) => c.late_duplicate_changes_state === true)}** tools`);
  for (const [t, n] of [["accept an idempotency key", `**${of((c) => c.key_parameter !== null)}**`], ["have a lookup that notices the effect", of((c) => c.has_outcome_lookup === true)], ["can be undone exactly, in every case tried", of((c) => c.has_compensation_or_undo === true)], ["have an extra effect when a call is repeated at once", of((c) => c.duplicate_effect_on_retry_without_key === true)], ["change the state when a repeat arrives late", `**${of((c) => c.late_duplicate_changes_state === true)}**`]]) says(CASE, `| ${t} | ${n} |`);
  const edits = trials.filter((r) => r.kind === "trial" && r.tool === "edit_file" && r.trial === "R2"), lost = edits.filter((r) => r.kind === "trial" && !r.facts["stateFits"] && !r.facts["refusedCleanly"]);
  assert.equal(lost.length, 3); assert.equal(new Set(lost.map((r) => (r.kind === "trial" ? r.case : ""))).size, 1); says(CASE, "3 of 10 races");

  const repairs = json("data/repairs.json") as { status: string }[], done = repairs.filter((r) => r.status === "repaired").length, none = repairs.filter((r) => r.status === "no safe plan").length;
  says(README, `All ${done + none} workflows were unsafe as given: ${done} were repaired, and ${none} have no safe plan`); assert.equal(done + none, repairs.length);
  for (const d of [README, CASE]) says(d, `one of ${Object.keys(OPERATORS).length} operators`.replace(/^o/, d === CASE ? "O" : "o"));
  const plans = json("data/plans-tlc.json") as { agrees: boolean }[]; assert.ok(plans.every((p) => p.agrees)); says(README, `all ${plans.length} plans`);

  const good = (set: keyof typeof sets, arm: string) => sets[set].filter((s) => { const r = results(set).filter((x) => x.scenario === s.id && x.arm === arm); assert.equal(r.length, TRIALS); return r.every((x) => x.right); }).length, [n, a, c, r] = ["naive", "annotations", "contracts", "repaired"] as const;
  says(README, `gives ${good("heldout2", n)}, ${good("heldout2", a)}, ${good("heldout2", c)} and ${good("heldout2", r)} of ${sets.heldout2.length}`);
  says(CASE, `That alone gives ${good("heldout", c)} of ${sets.heldout.length}. Trusting their hints gives ${good("heldout", a)}`);
  says(DEMO, `no harm in ${good("heldout", r)}. Naive retry: ${good("heldout", n)}. Good safeguards without the repair: ${good("heldout", c)}`);
  const phantom = (set: keyof typeof sets, arm: string) => results(set).filter((x) => x.arm === arm).reduce((k, x) => k + x.phantom, 0);
  says(CASE, `removed all phantom compensation, ${phantom("heldout", c)} cases in the first set and ${phantom("heldout2", c)} in the second`); assert.equal(phantom("heldout", r) + phantom("heldout2", r), 0);
  const all = [...results("dev"), ...results("heldout"), ...results("heldout2")], refused = new Set(all.filter((x) => x.arm === r && x.status === "refused to start" && x.falseBlock).map((x) => x.scenario));
  says(README, `That happened in ${refused.size} of ${repairs.length}`); says(GUIDE, `Two of the ${repairs.length} test jobs`); assert.deepEqual([...refused].sort(), ["d10", "h23"]);
  const ms = json("data/latency.json").ms as Record<string, Record<string, { p50: number }>>, extra = Math.max(...Object.values(ms).map((x) => x[r]!.p50 - x[n]!.p50));
  assert.ok(extra <= 3.5 && extra > 2, `${extra}`); says(CASE, "up to 3 ms");
});

test("the sabotage counts in the text are the number of breaks in the scripts", () => {
  const count = (f: string) => [...lf(f).matchAll(/^ {2}\["/gm)].length, probe = count("test/mutate.ts"), plan = count("test/mutate-plan.ts");
  says(README, `breaks the probe in ${probe} places`); says(README, `breaks Phase C in ${plan} places`); says(CASE, `${probe + plan} of ${probe + plan} broken versions of the code`);
});

test("the guide explains every message with which the mediator hands over", () => {
  for (const m of lf("src/plan/mediator.ts").matchAll(/return stop\(s, "([^"]+)"\)/g)) says(GUIDE, m[1]!);
});

test("links between files lead somewhere", () => {
  const docs = ["README.md", "tools/README.md", ...["docs", "docs/counterexamples", "case-studies"].flatMap((d) => readdirSync(d).filter((f) => f.endsWith(".md")).map((f) => `${d}/${f}`))];
  for (const d of docs) for (const m of lf(d).matchAll(/\]\((?!https?:)([^)#]*)(#[^)]*)?\)/g)) {
    const to = m[1] ? join(dirname(d), m[1]) : d; assert.ok(existsSync(to), `${d}: ${m[1]}`);
    if (m[2]) assert.ok([...lf(to).matchAll(/^#+ (.*)$/gm)].some((h) => "#" + h[1]!.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").trim().replaceAll(" ", "-") === m[2]), `${d}: ${m[1]}${m[2]}`);
  }
});
