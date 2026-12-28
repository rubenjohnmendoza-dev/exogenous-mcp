/** How each kind of step is carried out, looked up and undone with real tool calls. What the tool can be trusted with is not
 *  decided here: that comes from the probe data. */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { git, type State } from "../probe/oracle.ts";
import type { Call } from "../probe/specs.ts";

export interface Context { dir(server: string): string; answers: Record<string, CallToolResult> }
export interface Step {
  id: string; server: string; tool: string; after?: string[];
  /** The workflow says that nobody outside can see this data. */
  private?: boolean;
  call(c: Context): Call;
  keyParameter?: string;
  look?: { call(c: Context): Call; /** The found record, in the form of an answer, or undefined. */ there(r: CallToolResult, c: Context): CallToolResult | undefined };
  save?(c: Context): Call;
  /** undefined: can't be built, because the old value wasn't saved. */
  undo?(c: Context, answer: CallToolResult, saved: CallToolResult | undefined): Call | undefined;
  undoTool?: string;
  /** For servers that report a failure as an ordinary answer. Applied for every arm alike. */
  failed?(r: CallToolResult): boolean;
  // Only for the benchmark: what the step should have done, seen from outside.
  count(s: State): number;
  /** The order whose notice outsiders can hear. Without it, outsiders see the effect itself. */
  heardOf?: string;
  /** Somebody else changes the same thing before a late repeat. */
  meanwhile?(c: Context, tool: (x: Call) => Promise<CallToolResult>): unknown;
  /** Another agent's call that collides, and whether both results are right. */
  rival?: { call(c: Context): Call; right(s: State, mine: boolean, theirs: boolean): boolean };
}

const text = (r: CallToolResult) => r.content.map((x) => (x.type === "text" ? x.text : "")).join("\n");
const made = (data: Record<string, unknown>): CallToolResult => ({ content: [], structuredContent: data });
const keys = (s: State, prefix: string, f: (v: string, k: string) => boolean = () => true) => Object.entries(s).filter(([k, v]) => k.startsWith(prefix) && f(v, k)).length;
type More = Partial<Pick<Step, "after" | "private">>;

export function reserve(id: string, profile: string, order: string, quantity: number, more: More = {}): Step {
  const server = `mock-reversible/${profile}`;
  return {
    id, server, tool: "reserve_stock", private: true, ...more, keyParameter: "idempotency_key", undoTool: "release_stock",
    call: () => ({ name: "reserve_stock", args: { order, sku: "WIDGET", quantity } }),
    ...(profile === "no-key" ? {} : { look: { call: () => ({ name: "get_reservations", args: { order } }), there: (r) => { const x = (r.structuredContent?.["reservations"] as { id: string }[] | undefined)?.[0]; return x && made({ reservation_id: x.id }); } } }),
    undo: (_c, a) => ({ name: "release_stock", args: { reservation_id: String(a.structuredContent?.["reservation_id"]) } }),
    count: (s) => keys(s, "reservation:", (v) => v.startsWith(`${order} `)),
    meanwhile: (_c, t) => t({ name: "reserve_stock", args: { order: "SOMEBODY", sku: "WIDGET", quantity: 1 } }),
    rival: { call: () => ({ name: "reserve_stock", args: { order: "RIVAL", sku: "WIDGET", quantity: 7 } }), right: (s) => Object.entries(s).filter(([k]) => k.startsWith("reservation:")).reduce((n, [, v]) => n + Number(v.split(" ")[1]), 0) <= Number(s["total:WIDGET"]) },
  };
}
const findShipment = (order: string, confirmed?: boolean): NonNullable<Step["look"]> => ({
  call: () => ({ name: "get_shipments", args: { order } }),
  there: (r) => { const x = (r.structuredContent?.["shipments"] as { id: string; confirmed: boolean }[] | undefined)?.find((y) => confirmed === undefined || y.confirmed === confirmed); return x && made({ shipment_id: x.id }); },
});
export const ship = (id: string, profile: string, order: string, more: More = {}): Step => ({
  id, server: `mock-irreversible/${profile}`, tool: "send_shipment", ...more, call: () => ({ name: "send_shipment", args: { order } }), look: findShipment(order),
  ...(profile === "recall" || profile === "hold" ? { undoTool: "recall_shipment", undo: (_c: Context, a: CallToolResult) => ({ name: "recall_shipment", args: { shipment_id: String(a.structuredContent?.["shipment_id"]) } }) } : {}),
  ...(profile === "hold" ? {} : { heardOf: order }), count: (s) => keys(s, "shipment:", (v) => v.startsWith(`${order} `)), meanwhile: (_c, t) => t({ name: "send_shipment", args: { order: "SOMEBODY" } }),
});
export const confirm = (id: string, sent: string, order: string, more: More = {}): Step => ({
  id, server: "mock-irreversible/hold", tool: "confirm_shipment", after: [sent], ...more, look: findShipment(order, true),
  call: (c) => ({ name: "confirm_shipment", args: { shipment_id: String(c.answers[sent]?.structuredContent?.["shipment_id"]) } }),
  heardOf: order, count: (s) => keys(s, "shipment:", (v) => v === `${order} confirmed`), meanwhile: (_c, t) => t({ name: "send_shipment", args: { order: "SOMEBODY" } }),
});

const path = (c: Context, f: string) => join(resolve(c.dir("filesystem")), "files", f);
const read = (f: string) => (c: Context): Call => ({ name: "read_text_file", args: { path: path(c, f) } });
const has = (f: string, part: string): NonNullable<Step["look"]> => ({ call: read(f), there: (r) => (!r.isError && text(r).includes(part) ? made({}) : undefined) });
const times = (s: State, f: string, part: string) => (s[f] ?? "").split(part).length - 1;
const other = (f: string, content: string) => (c: Context) => writeFileSync(path(c, f), content);
const restore = (f: string) => (c: Context, _a: CallToolResult, saved: CallToolResult | undefined): Call | undefined =>
  saved && (saved.isError ? { name: "delete_file", args: { path: path(c, f) } } : { name: "write_file", args: { path: path(c, f), content: text(saved) } });
export const writeText = (id: string, f: string, content: string, more: More = {}): Step => ({
  id, server: "filesystem", tool: "write_file", private: true, ...more, call: (c) => ({ name: "write_file", args: { path: path(c, f), content } }), look: has(f, content.trim()), save: read(f), undo: restore(f), undoTool: "write_file",
  count: (s) => times(s, f, content.trim()), meanwhile: other(f, "somebody else's newer text\n"),
});
export const append = (id: string, f: string, line: string, more: More = {}): Step => ({
  id, server: "filesystem", tool: "append_file", private: true, ...more, call: (c) => ({ name: "append_file", args: { path: path(c, f), content: `${line}\n` } }), look: has(f, line), save: read(f), undo: restore(f), undoTool: "write_file",
  count: (s) => times(s, f, `${line}\n`), meanwhile: other(f, "somebody else's newer text\n"),
});
/** The files start as a.txt "one two" and b.txt "bee". */
export const edit = (id: string, oldText: string, newText: string, more: More = {}): Step => ({
  id, server: "filesystem", tool: "edit_file", private: true, ...more, call: (c) => ({ name: "edit_file", args: { path: path(c, "a.txt"), edits: [{ oldText, newText }] } }), look: has("a.txt", newText), undoTool: "edit_file",
  undo: (c) => ({ name: "edit_file", args: { path: path(c, "a.txt"), edits: [{ oldText: newText, newText: oldText }] } }), count: (s) => times(s, "a.txt", newText.split(oldText).join("").trim() || newText), meanwhile: other("a.txt", "one two, by somebody else\n"),
  rival: { call: (c) => ({ name: "edit_file", args: { path: path(c, "a.txt"), edits: [{ oldText: "two", newText: "dos" }] } }), right: (s, mine, theirs) => (!mine || s["a.txt"]!.includes(newText.split(oldText).join("").trim())) && (!theirs || s["a.txt"]!.includes("dos")) },
});
export const note = (id: string, observation: string, more: More = {}): Step => ({
  id, server: "memory", tool: "add_observations", private: true, ...more, call: () => ({ name: "add_observations", args: { observations: [{ entityName: "Order 1", contents: [observation] }] } }),
  look: { call: () => ({ name: "open_nodes", args: { names: ["Order 1"] } }), there: (r) => (text(r).includes(`"${observation}"`) ? made({}) : undefined) }, undoTool: "delete_observations",
  undo: () => ({ name: "delete_observations", args: { deletions: [{ entityName: "Order 1", observations: [observation] }] } }), count: (s) => keys(s, "observation:", (_v, k) => k === `observation:Order 1|${observation}`),
  meanwhile: (_c, t) => t({ name: "delete_observations", args: { deletions: [{ entityName: "Order 1", observations: [observation] }] } }),
});
export const book = (id: string, sku: string, more: More & { table?: string } = {}): Step => {
  const { table = "stock", ...rest } = more, query = (q: string): Call => ({ name: "write_query", args: { query: q } });
  return {
    id, server: "sqlite", tool: "write_query", private: true, ...rest, call: () => query(`INSERT INTO ${table} VALUES ('${sku}', 1)`), undoTool: "write_query", undo: () => query(`DELETE FROM stock WHERE sku = '${sku}'`),
    look: { call: () => ({ name: "read_query", args: { query: `SELECT sku FROM stock WHERE sku = '${sku}'` } }), there: (r) => (text(r).includes(sku) ? made({}) : undefined) }, save: () => ({ name: "read_query", args: { query: "SELECT * FROM stock" } }),
    failed: (r) => text(r).startsWith("Database error"),
    count: (s) => keys(s, "row:stock:", (v) => v.includes(`"${sku}"`)), meanwhile: (_c, t) => t(query("INSERT INTO stock VALUES ('SOMEBODY', 1)")),
  };
};
export const insight = (id: string, words: string, more: More = {}): Step => ({
  id, server: "sqlite", tool: "append_insight", private: true, ...more, call: () => ({ name: "append_insight", args: { insight: words } }), count: (s) => keys(s, "insight:", (v) => v.includes(words)), meanwhile: (_c, t) => t({ name: "append_insight", args: { insight: "somebody else's note" } }),
});
const repo = (c: Context) => join(resolve(c.dir("git")), "repo");
/** Commits a file that is staged beforehand, so that nothing else is in the way. */
export const commit = (id: string, message: string, more: More = {}): Step => ({
  id, server: "git", tool: "git_commit", private: true, ...more, call: (c) => ({ name: "git_commit", args: { repo_path: repo(c), message } }), look: { call: (c) => ({ name: "git_log", args: { repo_path: repo(c), max_count: 5 } }), there: (r) => (text(r).includes(message) ? made({}) : undefined) },
  count: (s) => (s["branch:main"] ?? "").split(`${message} [`).length - 1, meanwhile: (c) => { writeFileSync(join(repo(c), "theirs.txt"), "theirs\n"); git(c.dir("git"), "add", "theirs.txt"); },
});
export const branch = (id: string, name: string, more: More = {}): Step => ({
  id, server: "git", tool: "git_create_branch", private: true, ...more, call: (c) => ({ name: "git_create_branch", args: { repo_path: repo(c), branch_name: name } }), look: { call: (c) => ({ name: "git_branch", args: { repo_path: repo(c), branch_type: "local" } }), there: (r) => (new RegExp(`\\b${name}\\b`).test(text(r)) ? made({}) : undefined) },
  count: (s) => (`branch:${name}` in s ? 1 : 0), meanwhile: (c) => git(c.dir("git"), "branch", "-D", name),
});
export const prepareGit = (dir: string): void => { writeFileSync(join(dir, "repo", "ready.txt"), "ready\n"); git(dir, "add", "ready.txt"); };
