/** Sabotage check: break the probe in one place at a time, in a copy, and require a test to fail. */
import { spawn } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const W = "src/probe/transport.ts", H = "src/probe/harness.ts", O = "src/probe/oracle.ts", I = "src/probe/infer.ts", C = "src/mocks/counterparty.ts";
const mutants: [name: string, file: string, from: string, to: string][] = [
  // Fault injection
  ["duplicate delivery is switched off", W, 'if (fault === "deliver-twice") await this.inner.send(m);', ""],
  ["answers are never lost", W, "this.lost.add(m.id);", ""],
  ["the lost answer isn't kept", W, "this.lostAnswer ??= m;", ""],
  ["the harness doesn't ask for a duplicate", H, 's.wire.next = "deliver-twice";', ""],
  ["the harness doesn't wait for a lost commit", H, "i < 200 && (!s.wire.lostAnswer || same(before, await s.look()))", "false"],
  ["no retry after the lost answer", H, "const first = await lose(s, s.a, s.s0), retry = await send(s, s.a),", "const first = await lose(s, s.a, s.s0), retry = first.answer!,"],
  ["the server isn't restarted in K3", H, "if (restart) await s.reopen();", ""],
  ["the key isn't sent", H, "args: { ...c.args, [key!]: k }", "args: { ...c.args }"],
  ["K2 uses the same key", H, 'pair("K2", "key-2", false)', 'pair("K2", "key-1", false)'],
  ["the reason for the refusal stays", H, "c.refusal!.clear(s.dir);", ""],
  ["the race runs one after the other", H, "(await Promise.all([send(s, s.a), send(s.second ?? s, s.b!)]))", "[await send(s, s.a), await send(s.second ?? s, s.b!)]"],
  ["the counterparty doesn't look before the undo", H, "if (first) other.look();", ""],
  ["the counterparty always looks before the undo", H, "if (first) other.look();", "other.look();"],
  ["the undo isn't sent", H, "for (const x of u.calls(s.dir, r, s.setup)) answers.push(plain(await send(s, x), s.dir));", ""],
  ["the undo isn't repeated in U2", H, "for (const x of calls) answers.push(plain(await send(s, x), s.dir));", ""],
  // Ignoring outcomes
  ["outcomes are ignored: every state looks the same", O, "=== 0; };", ">= 0; };"],
  ["the duplicate's effect is ignored", H, "return { facts: { extra: effect(d) }, evidence: { answersOnTheWire", "return { facts: { extra: false }, evidence: { answersOnTheWire"],
  ["errors are ignored in the baseline", H, "works = !r.isError && !same(s.s0, s1);", "works = true;"],
  ["changes are taken for additions", O, "(b[k]!.startsWith(a[k]!) ? d.appended : d.changed)", "d.appended"],
  ["removals are missed", O, "if (!(k in b)) d.removed.push(k);", ""],
  ["additions are missed", O, "if (!(k in a)) d.added.push(k); else if (a[k] !== b[k])", "if (k in a && a[k] !== b[k])"],
  ["the state is read before the notice", H, "seen = await s.look(); else await sleep(3);", "seen = s.s0; else await sleep(3);"],
  ["folders stay in the answers", H, '"<dir>"), text)', "p), text)"],
  ["the counterparty takes back a reaction", C, "for (const n of fresh) if", "this.reactions.length = 0; for (const n of fresh) if"],
  ["the counterparty ignores a withdrawal", C, "&& !withdrawn.has(n.id)", ""],
  ["a refusal that left something behind is called clean", H, "&& same(alone[0]!, state)) || false", ") || false"],
  ["an error and a success are taken as the same answer", H, 'a.startsWith("ERROR ") && b.startsWith("ERROR ")', 'a.startsWith("ERROR ") || b.startsWith("ERROR ")'],
  // Rules
  ["a clean refusal is called a wrong result", I, ' && !x.facts["refusedCleanly"]', ""],
  ["a lying idempotentHint isn't reported", I, 'if (a["idempotentHint"] && bad)', "if (false && bad)"],
  ["every idempotentHint: true is called a lie", I, 'if (a["idempotentHint"] && bad)', 'if (a["idempotentHint"])'],
  ["a missing hint counts as a claim", I, 'if (typeof a["idempotentHint"] === "boolean") {', "{"],
  ["only D counts, not T", I, 'either(any("D", "extra"), any("T", "extra"))', 'either(any("D", "extra"))'],
  ["only T counts, not D", I, 'either(any("D", "extra"), any("T", "extra"))', 'either(any("T", "extra"))'],
  ["the best case decides", I, "v.includes(true) ? true : v.includes(\"varies\") ? \"varies\" : false;\n  };\n  const either", "v.every((x) => x === true) ? true : false;\n  };\n  const either"],
  ["repeats that disagree are hidden", I, ': "varies";\n}', ': (rows[0]!.facts[fact] as Fact);\n}'],
  ["a key parameter is enough to be accepted", I, "k1 ? false : k2 ?", "k2 ?"],
  ["an untestable key is called accepted", I, 'k2 ? true : "untestable"', "true"],
  ["a race that goes wrong once is excused", I, "r.some((x) => !x.facts[\"stateFits\"] &&", "r.every((x) => !x.facts[\"stateFits\"] &&"],
  ["wrong answers in a race are ignored", I, '? "partial" : true;', "? true : true;"],
  ["a lookup that changes things counts", I, '&& agree(of("Q", c), "readsOnly") === true', ""],
  ["one restored case is enough for an undo", I, "undone.every(Boolean) ? true", "undone.some(Boolean) ? true"],
  ["a reaction that remains is ignored", I, 'either(any("O2", "reactionRemains"), any("O3", "reactionRemains"))', 'either(any("O3", "reactionRemains"))'],
  ["no counterparty is called safe", I, 'of("O2").length === 0 ? "unknown"', 'of("O2").length === 0 ? true'],
  ["a tool that never worked gets a contract", I, "if (!probed) return", "if (false) return"],
  ["destructive changes aren't compared", I, 'if (a["destructiveHint"] === false && harm)', "if (false && harm)"],
  ["the undo's need for saved data isn't listed", I, "if (saved.length) out.push", "if (false) out.push"],
  ["late duplicates aren't listed", I, "&& c.late_duplicate_changes_state === true) out.push", "&& false) out.push"],
];

const root = mkdtempSync(join(tmpdir(), "probe-mutate-")), quick = ["test/infer.test.ts", "test/harness.test.ts"], full = ["test/truth.test.ts"];
const passes = (dir: string, files: string[]) => new Promise<boolean>((done) => {
  // A broken probe that hangs has been noticed too.
  const p = spawn(process.execPath, ["--test", ...files], { cwd: dir, stdio: "ignore" }), t = setTimeout(() => p.kill(), 90_000);
  p.on("exit", (code) => { clearTimeout(t); done(code === 0); });
});
function copy(id: string): string {
  const dir = join(root, id);
  for (const d of ["src", "test", "package.json"]) cpSync(d, join(dir, d), { recursive: true });
  symlinkSync(join(process.cwd(), "node_modules"), join(dir, "node_modules"), "junction");
  return dir;
}
const survived: string[] = [];
try {
  if (!(await passes(copy("control"), [...quick, ...full]))) throw new Error("the unbroken copy fails its own tests, so nothing can be concluded");
  const queue = [...mutants.entries()];
  await Promise.all(Array.from({ length: 5 }, async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const [i, [name, file, from, to]] = job, dir = copy(String(i)), path = join(dir, file), before = readFileSync(path, "utf8").replaceAll("\r\n", "\n"), n = before.split(from).length - 1;
      if (n !== 1) throw new Error(`"${name}": the text to break must occur exactly once in ${file}, found ${n}`);
      writeFileSync(path, before.replace(from, () => to));
      if ((await passes(dir, quick)) && (await passes(dir, full))) survived.push(name);
    }
  }));
} finally { rmSync(root, { recursive: true, force: true, maxRetries: 40, retryDelay: 200 }); }
console.log(`${mutants.length - survived.length} of ${mutants.length} sabotaged versions were caught`);
for (const s of survived) console.log(`  NOT caught: ${s}`);
process.exitCode = survived.length ? 1 : 0;
