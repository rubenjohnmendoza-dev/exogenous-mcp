/** node src/probe/report.ts [--check]   Makes data/contracts.*, data/mismatches.csv, data/review.csv and the tables in docs/probe-results.md
 *  from data/probe-raw.jsonl. With --check it only says whether they still match. */
import { readFileSync, writeFileSync } from "node:fs";
import type { Declared, Row, Trial } from "./harness.ts";
import { compare, FIELDS, infer, review, type Contract } from "./infer.ts";
import { POLICIES, resolve } from "./policy.ts";

const RAW = "data/probe-raw.jsonl", DOC = "docs/probe-results.md";
const lf = (s: string) => s.replaceAll("\r\n", "\n");
export const load = (): Row[] => lf(readFileSync(RAW, "utf8")).trim().split("\n").map((l) => JSON.parse(l) as Row);
const cell = (v: unknown) => { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
const csv = (head: string[], rows: unknown[][]) => [head, ...rows].map((r) => r.map(cell).join(",")).join("\n") + "\n";
const md = (head: string[], rows: unknown[][]) => [head, head.map(() => "---"), ...rows].map((r) => `| ${r.map((c) => String(c).replaceAll("|", "\\|").replaceAll("\n", " ")).join(" | ")} |`).join("\n");
const word = (v: unknown) => (v === true ? "yes" : v === false ? "no" : String(v));

export function outputs(rows: Row[]): { files: Record<string, string>; tables: Record<string, string> } {
  const declared = rows.filter((r) => r.kind === "tool") as Declared[], trials = rows.filter((r) => r.kind === "trial") as Trial[], all = infer(rows), odd = compare(rows), people = review(rows);
  const hint = (c: Contract, h: string) => { const v = declared.find((d) => d.server === c.server && d.tool === c.tool)!.annotations?.[h]; return v === undefined ? "missing" : String(v); };
  const official = all.filter((c) => c.official), mocks = all.filter((c) => !c.official), done = official.filter((c) => c.probed);
  const count = (f: (c: Contract) => boolean) => `${done.filter(f).length} of ${done.length}`;
  // Rows that say the same about several tools of one server are shown as one. review.csv keeps them apart.
  const grouped = people.filter((p) => p.official).reduce<typeof people>((g, p) => { const same = g.find((x) => x.rule === p.rule && x.server === p.server && x.why === p.why); if (same) same.tool += `, ${p.tool}`; else g.push({ ...p }); return g; }, []);
  const short = (c: Contract) => [c.server, `\`${c.tool}\``];
  const files = {
    "data/contracts.json": JSON.stringify(all.map((c) => ({ ...c, declared: declared.find((d) => d.server === c.server && d.tool === c.tool)!.annotations })), null, 1) + "\n",
    "data/contracts.csv": csv(["server", "tool", "official", "probed", "key_parameter", ...FIELDS, "declared_idempotentHint", "declared_destructiveHint", "declared_readOnlyHint"], all.map((c) => [c.server, c.tool, c.official, c.probed, c.key_parameter, ...FIELDS.map((f) => c[f]), hint(c, "idempotentHint"), hint(c, "destructiveHint"), hint(c, "readOnlyHint")])),
    "data/mismatches.csv": csv(["server", "tool", "hint", "declared", "observed", "kind", "case", "evidence"], odd.map((m) => [m.server, m.tool, m.hint, m.declared, m.observed, m.kind, m.case, m.evidence])),
    "data/review.csv": csv(["rule", "server", "tool", "why", "policy_resolution", "decision"], people.filter((p) => p.official).map((p) => [p.rule, p.server, p.tool, p.why, resolve(p), ""])),
  };
  const columns: [string, (c: Contract) => unknown][] = [
    ["Accepts a key", (c) => word(c.accepts_idempotency_key)], ["Lookup", (c) => word(c.has_outcome_lookup)], ["Undo", (c) => word(c.has_compensation_or_undo)], ["Prompt repeat has an extra effect", (c) => word(c.duplicate_effect_on_retry_without_key)],
    ["Late repeat changes the state", (c) => word(c.late_duplicate_changes_state)], ["Retry answers", (c) => c.retry_answer], ["Safe race, one server", (c) => word(c.serializable_under_concurrency)], ["Safe race, two servers", (c) => word(c.serializable_across_processes)], ["Undo can be repeated", (c) => word(c.undo_repeat_safe)],
  ];
  const lost = trials.filter((t) => t.trial === "T" && declared.find((d) => d.server === t.server)!.official);
  const races = [...new Set(trials.filter((t) => t.trial === "R2" && declared.find((d) => d.server === t.server)!.official).map((t) => `${t.server}\0${t.tool}\0${t.case}`))].map((k) => {
    const [server, tool, c] = k.split("\0"), r = trials.filter((t) => t.trial === "R2" && t.server === server && t.tool === tool && t.case === c), serial = r.filter((t) => t.facts["stateFits"] && t.facts["answersFit"]), clean = r.filter((t) => !serial.includes(t) && t.facts["refusedCleanly"]);
    return [server, `\`${tool}\``, c, serial.length, clean.length, r.length - serial.length - clean.length] as const;
  });
  const tables = {
    policy: md(["Rule", "Policy", "What the system does", "Rows"], Object.entries(POLICIES).map(([n, p]) => [n, `\`${p.id}\``, p.text, people.filter((x) => x.official && x.rule === Number(n)).length])),
    races: md(["Server", "Tool", "Case", "As if one after the other", "One call refused, nothing left behind", "Wrong result"], races.filter((r) => r[4] + r[5] > 0).map((r) => [...r])),
    servers: md(["Server", "Package and version", "Reported by the server", "Write tools probed", "Trials"], [...new Set(declared.filter((d) => d.official).map((d) => d.server))].map((s) => { const d = declared.find((x) => x.server === s)!; return [s, `\`${d.package}\` ${d.version}`, d.reported, `${done.filter((c) => c.server === s).length} of ${official.filter((c) => c.server === s).length}`, trials.filter((t) => t.server === s).length]; })
      .concat([[`${new Set(mocks.map((c) => c.server)).size} mock profiles`, "this repository", "-", `${mocks.filter((c) => c.probed).length} of ${mocks.length}`, trials.filter((t) => t.server.startsWith("mock")).length], ["**Total**", "", "", `${all.filter((c) => c.probed).length} of ${all.length}`, trials.length]])),
    totals: md(["Official write tools that...", "Count"], [
      ["accept an idempotency key", count((c) => c.accepts_idempotency_key === true)], ["have a lookup that notices the effect", count((c) => c.has_outcome_lookup === true)], ["can be undone exactly, in every case tried", count((c) => c.has_compensation_or_undo === true)],
      ["have an extra effect when a call is repeated at once", count((c) => c.duplicate_effect_on_retry_without_key === true)], ["change the state when a repeat arrives late", count((c) => c.late_duplicate_changes_state === true)],
      ["answer a retry with an error, although the first call worked (in at least one case)", count((c) => c.retry_answer.toString().includes("error"))],
      ["went wrong in a race in one server", count((c) => c.serializable_under_concurrency === false)], ["went wrong in a race between two servers", count((c) => c.serializable_across_processes === false)],
      ["kept an effect whose answer was lost", `${lost.filter((t) => t.facts["committedWithoutAnswer"]).length} of ${lost.length} trials`],
    ]),
    official: md(["Server", "Tool", ...columns.map(([n]) => n)], official.map((c) => [...short(c), ...columns.map(([, f]) => f(c))])),
    mocks: md(["Mock", "Tool", "Accepts a key", "Key survives a restart", "Remembers refusals", "Lookup", "Undo", "Undo can be repeated", "Prompt repeat has an extra effect", "Safe race, one server", "Seen outside before the commit", "Undo also stops the reaction"], mocks.map((c) => [...short(c), c.accepts_idempotency_key, c.key_survives_restart, c.remembers_refusals, c.has_outcome_lookup, c.has_compensation_or_undo, c.undo_repeat_safe, c.duplicate_effect_on_retry_without_key, c.serializable_under_concurrency, c.externally_observable_before_commit, c.compensation_recall_safe].map(word))),
    mismatches: md(["Server", "Tool", "Declared", "Observed", "Verdict", "Case", "Trial and evidence"], odd.filter((m) => m.official || m.kind === "contradicted").map((m) => [m.server, `\`${m.tool}\``, `${m.hint}: ${m.declared}`, m.observed, m.kind === "contradicted" ? "**Contradicted**" : "Safer than declared", m.case, m.evidence.length > 230 ? m.evidence.slice(0, 230) + "..." : m.evidence])),
    annotations: md(["Server", "Tool", "idempotentHint", "destructiveHint", "Prompt repeat has an extra effect"], official.map((c) => [...short(c), hint(c, "idempotentHint"), hint(c, "destructiveHint"), word(c.duplicate_effect_on_retry_without_key)])),
    review: md(["Rule", "Server", "Tool", "Why a person should look"], grouped.map((p) => [p.rule, p.server, p.tool.split(", ").map((t) => `\`${t}\``).join(", "), p.why])),
  };
  return { files, tables };
}

export function fill(doc: string, tables: Record<string, string>): string {
  for (const [k, v] of Object.entries(tables)) {
    const parts = doc.split(new RegExp(`(<!-- ${k} -->)\\n[^]*?(<!-- /${k} -->)`));
    if (parts.length !== 4) throw new Error(`docs/probe-results.md needs the marker ${k} exactly once`);
    doc = `${parts[0]}${parts[1]}\n${v}\n${parts[2]}${parts[3]}`;
  }
  return doc;
}
if (import.meta.main) {
  const check = process.argv.includes("--check"), { files, tables } = outputs(load()), doc = lf(readFileSync(DOC, "utf8")), all = { ...files, [DOC]: fill(doc, tables) };
  for (const [path, text] of Object.entries(all)) {
    if (!check) writeFileSync(path, text);
    else if (lf(readFileSync(path, "utf8")) !== text) { console.error(`${path} doesn't match ${RAW}`); process.exitCode = 1; }
  }
  if (check && !process.exitCode) console.log("everything matches the raw data");
}
