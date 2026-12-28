/** Reads what is really there, without asking the server. A state is a flat list of named entries. */
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Shipments } from "../mocks/irreversible.ts";
import type { Stock } from "../mocks/reversible.ts";

export type State = Record<string, string>;
export type Oracle = (dir: string, client: Client) => State | Promise<State>;

export const files: Oracle = (dir) => {
  const out: State = {}, root = join(dir, "files");
  for (const f of readdirSync(root, { recursive: true }).map(String)) {
    try { out[f.replaceAll("\\", "/")] = statSync(join(root, f)).isDirectory() ? "<dir>" : readFileSync(join(root, f), "utf8"); } catch { /* it vanished while we looked */ }
  }
  return out;
};

export const memory: Oracle = (dir) => {
  const out: State = {}, path = join(dir, "memory.jsonl");
  if (!existsSync(path)) return out;
  for (const line of readFileSync(path, "utf8").split("\n").filter((l) => l.trim())) {
    const r = JSON.parse(line) as Record<string, any>;
    if (r["type"] === "entity") { out[`entity:${r["name"]}`] = r["entityType"]; for (const o of r["observations"]) out[`observation:${r["name"]}|${o}`] = "yes"; }
    else if (r["type"] === "relation") out[`relation:${r["from"]}|${r["relationType"]}|${r["to"]}`] = "yes";
  }
  return out;
};

export const gitEnv = (dir: string): Record<string, string> => ({ GIT_CONFIG_GLOBAL: join(dir, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0" });
export function git(dir: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd: join(dir, "repo"), encoding: "utf8", env: { ...process.env, ...gitEnv(dir) }, stdio: ["ignore", "pipe", "ignore"] }).trimEnd();
}
/** Commits are shown as subject and tree, oldest first. Hashes and dates would differ on every run. */
export const repository: Oracle = (dir) => {
  const out: State = {}, root = join(dir, "repo");
  out["HEAD"] = readFileSync(join(root, ".git/HEAD"), "utf8").trim();
  for (const b of git(dir, "for-each-ref", "--format=%(refname:short)", "refs/heads").split("\n").filter(Boolean)) out[`branch:${b}`] = git(dir, "log", "--reverse", "--topo-order", "--format=%s [%T]", b, "--") + "\n";
  for (const l of git(dir, "ls-files", "--stage").split("\n").filter(Boolean)) { const [meta, path] = l.split("\t"); out[`staged:${path}`] = meta!.split(" ")[1]!; }
  for (const f of readdirSync(root).filter((x) => x !== ".git")) out[`file:${f}`] = readFileSync(join(root, f), "utf8");
  if (existsSync(join(root, ".git/MERGE_HEAD"))) out["merge"] = "in progress";
  return out;
};

export const database: Oracle = async (dir, client) => {
  const out: State = {}, db = new DatabaseSync(join(dir, "data.db"), { readOnly: true });
  try {
    for (const t of db.prepare("SELECT name, sql FROM sqlite_master WHERE type='table'").all() as { name: string; sql: string }[]) {
      out[`table:${t.name}`] = t.sql;
      for (const r of db.prepare(`SELECT rowid AS _row, * FROM "${t.name}"`).all() as Record<string, unknown>[]) out[`row:${t.name}:${r["_row"]}`] = JSON.stringify(r);
    }
  } finally { db.close(); }
  // The notes live only in the server's memory, so this part has to ask the server.
  const memo = await client.readResource({ uri: "memo://insights" }), text = (memo.contents[0] as { text?: string }).text ?? "";
  text.split("\n").filter((l) => l.startsWith("- ")).forEach((l, i) => { out[`insight:${i}`] = l; });
  return out;
};

export const stock: Oracle = (dir) => {
  const s = JSON.parse(readFileSync(join(dir, "state.json"), "utf8")) as Stock;
  return { ...Object.fromEntries(Object.entries(s.total).map(([k, v]) => [`total:${k}`, String(v)])), ...Object.fromEntries(s.reservations.map((r) => [`reservation:${r.id}`, `${r.order} ${r.quantity} ${r.sku}`])) };
};
export const shipments: Oracle = (dir) => {
  const s = JSON.parse(readFileSync(join(dir, "state.json"), "utf8")) as Shipments;
  return Object.fromEntries(s.shipments.map((x) => [`shipment:${x.id}`, `${x.order}${x.confirmed ? " confirmed" : " held"}`]));
};

export interface Diff { added: string[]; appended: string[]; changed: string[]; removed: string[] }
export function diff(a: State, b: State): Diff {
  const d: Diff = { added: [], appended: [], changed: [], removed: [] };
  for (const k of Object.keys(b).sort()) if (!(k in a)) d.added.push(k); else if (a[k] !== b[k]) (b[k]!.startsWith(a[k]!) ? d.appended : d.changed).push(k);
  for (const k of Object.keys(a).sort()) if (!(k in b)) d.removed.push(k);
  return d;
}
export const same = (a: State, b: State): boolean => { const d = diff(a, b); return d.added.length + d.appended.length + d.changed.length + d.removed.length === 0; };
