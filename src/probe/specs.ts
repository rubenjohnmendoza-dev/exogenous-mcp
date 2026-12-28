/** What to send to each tool. The contracts are not here: they are inferred from what happens. */
import { getDefaultEnvironment, type StdioServerParameters } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { IRREVERSIBLE } from "../mocks/irreversible.ts";
import { REVERSIBLE, type Stock } from "../mocks/reversible.ts";
import { database, files, git, gitEnv, memory, repository, shipments, stock, type Oracle } from "./oracle.ts";

export interface Call { name: string; args: Record<string, unknown> }
export interface Case {
  name: string;
  /** Tool calls that prepare the state. Their answers are passed on. `call` and `conflict` may also prepare files. The harness
   *  runs them once, before it takes the first picture of the state. */
  setup?: Call[];
  call(dir: string, setup: CallToolResult[]): Call;
  /** Collides with `call` in the race trials. */
  conflict(dir: string, setup: CallToolResult[]): Call;
  /** Somebody else changes the same thing between a call and its late duplicate. */
  meanwhile(dir: string, tool: (c: Call) => Promise<CallToolResult>): unknown;
  /** Undos to try, each a list of calls. `saved` means that the caller must have noted something down before the effect. */
  undos: { calls(dir: string, answer: CallToolResult, setup: CallToolResult[]): Call[]; saved?: boolean }[];
  /** For servers with a key: a call that is refused, and what makes the reason disappear. */
  refusal?: { call: Call; clear(dir: string): void };
}
export interface ToolSpec { tool: string; lookups(dir: string, name: string): Call[]; cases: Case[] }
export interface ServerSpec {
  id: string; package: string; version: string; official: boolean;
  start(dir: string): StdioServerParameters;
  seed(dir: string): void;
  oracle: Oracle;
  notices?: string;
  /** False if two server processes don't share the state that the tool changes. */
  shared?: (tool: string) => boolean;
  tools: ToolSpec[];
}

const field = (r: CallToolResult | undefined, k: string): string => String(r?.structuredContent?.[k]);
const write = (dir: string, f: string, text: string) => writeFileSync(join(dir, f), text);

// ---------------------------------------------------------------- filesystem
const at = (dir: string, p: string) => join(resolve(dir), "files", p);
const fsLook = (p: string) => (dir: string, name: string): Call[] => [{ name: "read_text_file", args: { path: at(dir, p === "new.txt" && name === "existing file" ? "a.txt" : p) } }, { name: "list_directory", args: { path: at(dir, ".") } }];
const fsTool = (tool: string, look: string, cases: Case[]): ToolSpec => ({ tool, lookups: fsLook(look), cases });
const wf = (dir: string, p: string, content: string): Call => ({ name: "write_file", args: { path: at(dir, p), content } });
const edit = (dir: string, oldText: string, newText: string): Call => ({ name: "edit_file", args: { path: at(dir, "a.txt"), edits: [{ oldText, newText }] } });
const del = (dir: string, p: string): Call => ({ name: "delete_file", args: { path: at(dir, p) } });
const move = (dir: string, a: string, b: string, name = "move_file"): Call => ({ name, args: { source: at(dir, a), destination: at(dir, b) } });
const filesystem: ServerSpec = {
  id: "filesystem", package: "@modelcontextprotocol/server-filesystem", version: "2.6.0", official: true, oracle: files,
  start: (dir) => ({ command: process.execPath, args: ["node_modules/@modelcontextprotocol/server-filesystem/dist/index.js", at(dir, ".")] }),
  seed: (dir) => { mkdirSync(at(dir, "empty"), { recursive: true }); write(dir, "files/a.txt", "one two\n"); write(dir, "files/b.txt", "bee\n"); },
  tools: [
    fsTool("write_file", "new.txt", [
      { name: "new file", call: (d) => wf(d, "new.txt", "first\n"), conflict: (d) => wf(d, "new.txt", "other\n"), meanwhile: (d) => write(d, "files/new.txt", "newer\n"), undos: [{ calls: (d) => [del(d, "new.txt")] }] },
      { name: "existing file", call: (d) => wf(d, "a.txt", "first\n"), conflict: (d) => wf(d, "a.txt", "other\n"), meanwhile: (d) => write(d, "files/a.txt", "newer\n"), undos: [{ calls: (d) => [wf(d, "a.txt", "one two\n")], saved: true }] },
    ]),
    fsTool("append_file", "a.txt", [
      { name: "existing file", call: (d) => ({ name: "append_file", args: { path: at(d, "a.txt"), content: "three\n" } }), conflict: (d) => ({ name: "append_file", args: { path: at(d, "a.txt"), content: "four\n" } }), meanwhile: (d) => write(d, "files/a.txt", "one two\nthree\nnewer\n"), undos: [{ calls: (d) => [wf(d, "a.txt", "one two\n")], saved: true }] },
    ]),
    fsTool("edit_file", "a.txt", [
      { name: "old text disappears", call: (d) => edit(d, "one", "uno"), conflict: (d) => edit(d, "two", "dos"), meanwhile: (d) => write(d, "files/a.txt", "one again\n"), undos: [{ calls: (d) => [edit(d, "uno", "one")] }] },
      { name: "old text remains", call: (d) => edit(d, "one", "one one"), conflict: (d) => edit(d, "two", "two two"), meanwhile: (d) => write(d, "files/a.txt", "one again\n"), undos: [{ calls: (d) => [edit(d, "one one", "one")] }] },
    ]),
    fsTool("create_directory", "new", [
      { name: "new directory", call: (d) => ({ name: "create_directory", args: { path: at(d, "new") } }), conflict: (d) => ({ name: "create_directory", args: { path: at(d, "new/deep") } }), meanwhile: (d) => rmSync(at(d, "new"), { recursive: true }), undos: [{ calls: (d) => [{ name: "delete_directory", args: { path: at(d, "new") } }] }] },
    ]),
    fsTool("move_file", "moved.txt", [
      { name: "free destination", call: (d) => move(d, "a.txt", "moved.txt"), conflict: (d) => move(d, "a.txt", "elsewhere.txt"), meanwhile: (d) => { rmSync(at(d, "moved.txt")); write(d, "files/a.txt", "a new file\n"); }, undos: [{ calls: (d) => [move(d, "moved.txt", "a.txt")] }] },
    ]),
    fsTool("copy_file", "copy.txt", [
      { name: "free destination", call: (d) => move(d, "a.txt", "copy.txt", "copy_file"), conflict: (d) => move(d, "b.txt", "copy.txt", "copy_file"), meanwhile: (d) => rmSync(at(d, "copy.txt")), undos: [{ calls: (d) => [del(d, "copy.txt")] }] },
    ]),
    fsTool("delete_file", "a.txt", [
      { name: "existing file", call: (d) => del(d, "a.txt"), conflict: (d) => move(d, "a.txt", "moved.txt"), meanwhile: (d) => write(d, "files/a.txt", "a new file\n"), undos: [{ calls: (d) => [wf(d, "a.txt", "one two\n")], saved: true }] },
    ]),
    fsTool("delete_directory", "empty", [
      { name: "empty directory", call: (d) => ({ name: "delete_directory", args: { path: at(d, "empty") } }), conflict: (d) => wf(d, "empty/f.txt", "f\n"), meanwhile: (d) => mkdirSync(at(d, "empty")), undos: [{ calls: (d) => [{ name: "create_directory", args: { path: at(d, "empty") } }] }] },
    ]),
  ],
};

// ---------------------------------------------------------------- memory
const ent = (name: string, ...observations: string[]) => ({ name, entityType: "order", observations });
const mk = (...entities: object[]): Call => ({ name: "create_entities", args: { entities } });
const rel = (from: string, to: string) => ({ from, to, relationType: "replaces" });
const mem = (name: string, args: Record<string, unknown>): Call => ({ name, args });
const addObs = (entityName: string, ...contents: string[]) => mem("add_observations", { observations: [{ entityName, contents }] });
const delObs = (entityName: string, ...observations: string[]) => mem("delete_observations", { deletions: [{ entityName, observations }] });
const seedGraph = [mk(ent("Order 1", "damaged"), ent("Order 2", "late")), mem("create_relations", { relations: [rel("Order 1", "Order 2")] })];
const memLook = (): Call[] => [mem("read_graph", {}), mem("open_nodes", { names: ["Order 1", "Order 3"] })];
const one = (tool: string, c: Omit<Case, "name" | "setup">): ToolSpec => ({ tool, lookups: memLook, cases: [{ name: "small graph", setup: seedGraph, ...c }] });
const memoryServer: ServerSpec = {
  id: "memory", package: "@modelcontextprotocol/server-memory", version: "2.2.4", official: true, oracle: memory,
  start: (dir) => ({ command: process.execPath, args: ["node_modules/@modelcontextprotocol/server-memory/dist/index.js"], env: { ...getDefaultEnvironment(), MEMORY_FILE_PATH: join(resolve(dir), "memory.jsonl") } }),
  seed: () => {},
  tools: [
    one("create_entities", { call: () => mk(ent("Order 3", "new")), conflict: () => mk(ent("Order 3", "other")), meanwhile: (_, t) => t(mem("delete_entities", { entityNames: ["Order 3"] })), undos: [{ calls: () => [mem("delete_entities", { entityNames: ["Order 3"] })] }] }),
    one("create_relations", { call: () => mem("create_relations", { relations: [rel("Order 2", "Order 1")] }), conflict: () => mem("delete_relations", { relations: [rel("Order 2", "Order 1")] }), meanwhile: (_, t) => t(mem("delete_relations", { relations: [rel("Order 2", "Order 1")] })), undos: [{ calls: () => [mem("delete_relations", { relations: [rel("Order 2", "Order 1")] })] }] }),
    one("add_observations", { call: () => addObs("Order 1", "refunded"), conflict: () => addObs("Order 1", "closed"), meanwhile: (_, t) => t(delObs("Order 1", "refunded")), undos: [{ calls: () => [delObs("Order 1", "refunded")] }] }),
    one("delete_entities", { call: () => mem("delete_entities", { entityNames: ["Order 1"] }), conflict: () => addObs("Order 1", "closed"), meanwhile: (_, t) => t(mk(ent("Order 1", "a new order"))), undos: [{ calls: () => [mk(ent("Order 1", "damaged")), mem("create_relations", { relations: [rel("Order 1", "Order 2")] })], saved: true }] }),
    one("delete_observations", { call: () => delObs("Order 1", "damaged"), conflict: () => addObs("Order 1", "damaged"), meanwhile: (_, t) => t(addObs("Order 1", "damaged")), undos: [{ calls: () => [addObs("Order 1", "damaged")] }] }),
    one("delete_relations", { call: () => mem("delete_relations", { relations: [rel("Order 1", "Order 2")] }), conflict: () => mem("create_relations", { relations: [rel("Order 1", "Order 2")] }), meanwhile: (_, t) => t(mem("create_relations", { relations: [rel("Order 1", "Order 2")] })), undos: [{ calls: () => [mem("create_relations", { relations: [rel("Order 1", "Order 2")] })] }] }),
  ],
};

// ---------------------------------------------------------------- git
const g = (dir: string, name: string, args: Record<string, unknown> = {}): Call => ({ name, args: { repo_path: join(resolve(dir), "repo"), ...args } });
const gitLook = (dir: string): Call[] => [g(dir, "git_status"), g(dir, "git_log", { max_count: 5 }), g(dir, "git_branch", { branch_type: "local" })];
const gitServer: ServerSpec = {
  id: "git", package: "mcp-server-git", version: "2026.12.25", official: true, oracle: repository,
  start: (dir) => ({ command: resolve(process.platform === "win32" ? "servers/git/.venv/Scripts/python.exe" : "servers/git/.venv/bin/python"), args: ["-m", "mcp_server_git", "--repository", join(resolve(dir), "repo")], env: { ...getDefaultEnvironment(), ...gitEnv(resolve(dir)) } }),
  // On branch main: a.txt is changed and not staged, b.txt is new and staged. Branches "side" and "other" each have one more commit.
  seed: (dir) => {
    mkdirSync(join(dir, "repo"), { recursive: true });
    write(dir, "gitconfig", "[user]\n\tname = Probe\n\temail = probe@example.invalid\n[core]\n\tautocrlf = false\n[init]\n\tdefaultBranch = main\n");
    git(dir, "init", "-q"); write(dir, "repo/a.txt", "one\n"); git(dir, "add", "."); git(dir, "commit", "-qm", "start");
    for (const b of ["side", "other"]) { git(dir, "checkout", "-q", "-b", b, "main"); write(dir, `repo/${b}.txt`, `${b}\n`); git(dir, "add", "."); git(dir, "commit", "-qm", `work on ${b}`); }
    git(dir, "checkout", "-q", "main");
  },
  tools: [
    { tool: "git_add", lookups: gitLook, cases: [
      { name: "new file", call: (d) => { write(d, "repo/new.txt", "new\n"); return g(d, "git_add", { files: ["new.txt"] }); }, conflict: (d) => { write(d, "repo/second.txt", "second\n"); return g(d, "git_add", { files: ["second.txt"] }); }, meanwhile: (d) => write(d, "repo/new.txt", "changed later\n"), undos: [{ calls: (d) => [g(d, "git_reset")] }] },
      { name: "file staged before", call: (d) => { write(d, "repo/a.txt", "two\n"); git(d, "add", "a.txt"); write(d, "repo/a.txt", "three\n"); return g(d, "git_add", { files: ["a.txt"] }); }, conflict: (d) => { write(d, "repo/second.txt", "second\n"); return g(d, "git_add", { files: ["second.txt"] }); }, meanwhile: (d) => write(d, "repo/a.txt", "changed later\n"), undos: [{ calls: (d) => [g(d, "git_reset")] }] },
    ] },
    { tool: "git_commit", lookups: gitLook, cases: [
      { name: "one staged file", call: (d) => { write(d, "repo/new.txt", "new\n"); git(d, "add", "new.txt"); return g(d, "git_commit", { message: "add new" }); }, conflict: (d) => g(d, "git_commit", { message: "other message" }), meanwhile: (d) => { write(d, "repo/theirs.txt", "theirs\n"); git(d, "add", "theirs.txt"); }, undos: [{ calls: (d) => [g(d, "git_reset")] }] },
    ] },
    { tool: "git_reset", lookups: gitLook, cases: [
      { name: "one staged file", call: (d) => { write(d, "repo/new.txt", "new\n"); git(d, "add", "new.txt"); return g(d, "git_reset"); }, conflict: (d) => { write(d, "repo/second.txt", "second\n"); return g(d, "git_add", { files: ["second.txt"] }); }, meanwhile: (d) => { write(d, "repo/theirs.txt", "theirs\n"); git(d, "add", "theirs.txt"); }, undos: [{ calls: (d) => [g(d, "git_add", { files: ["new.txt"] })], saved: true }] },
    ] },
    { tool: "git_create_branch", lookups: gitLook, cases: [
      { name: "new name", call: (d) => g(d, "git_create_branch", { branch_name: "topic" }), conflict: (d) => g(d, "git_create_branch", { branch_name: "topic", base_branch: "side" }), meanwhile: (d) => git(d, "branch", "-D", "topic"), undos: [] },
    ] },
    { tool: "git_checkout", lookups: gitLook, cases: [
      { name: "existing branch", call: (d) => g(d, "git_checkout", { branch_name: "side" }), conflict: (d) => g(d, "git_checkout", { branch_name: "other" }), meanwhile: (d) => git(d, "checkout", "-q", "main"), undos: [{ calls: (d) => [g(d, "git_checkout", { branch_name: "main" })], saved: true }] },
    ] },
    { tool: "git_merge", lookups: gitLook, cases: [
      { name: "side branch", call: (d) => g(d, "git_merge", { source_branch: "side" }), conflict: (d) => g(d, "git_merge", { source_branch: "other" }), meanwhile: (d) => { git(d, "checkout", "-q", "side"); write(d, "repo/more.txt", "more\n"); git(d, "add", "."); git(d, "commit", "-qm", "more on side"); git(d, "checkout", "-q", "main"); }, undos: [{ calls: (d) => [g(d, "git_reset")] }] },
    ] },
  ],
};

// ---------------------------------------------------------------- sqlite
const sql = (name: string, query: string): Call => ({ name, args: { query } });
const outside = (dir: string, q: string) => { const db = new DatabaseSync(join(dir, "data.db")); db.exec(q); db.close(); };
const sqlLook = (): Call[] => [sql("read_query", "SELECT * FROM stock ORDER BY sku"), { name: "list_tables", args: {} }];
const sqlite: ServerSpec = {
  id: "sqlite", package: "mcp-server-sqlite", version: "2025.4.25", official: true, oracle: database,
  start: (dir) => ({ command: resolve(process.platform === "win32" ? "servers/sqlite/.venv/Scripts/python.exe" : "servers/sqlite/.venv/bin/python"), args: ["-c", "from mcp_server_sqlite import main; main()", "--db-path", join(resolve(dir), "data.db")] }),
  seed: (dir) => outside(dir, "CREATE TABLE stock (sku TEXT, quantity INTEGER); INSERT INTO stock VALUES ('WIDGET', 10)"),
  shared: (tool) => tool !== "append_insight",
  tools: [
    { tool: "write_query", lookups: sqlLook, cases: [
      { name: "insert", call: () => sql("write_query", "INSERT INTO stock VALUES ('GADGET', 5)"), conflict: () => sql("write_query", "INSERT INTO stock VALUES ('GIZMO', 7)"), meanwhile: (d) => outside(d, "DELETE FROM stock WHERE sku = 'GADGET'"), undos: [{ calls: () => [sql("write_query", "DELETE FROM stock WHERE sku = 'GADGET'")] }] },
      { name: "relative update", call: () => sql("write_query", "UPDATE stock SET quantity = quantity - 1 WHERE sku = 'WIDGET'"), conflict: () => sql("write_query", "UPDATE stock SET quantity = quantity * 2 WHERE sku = 'WIDGET'"), meanwhile: (d) => outside(d, "UPDATE stock SET quantity = 50"), undos: [{ calls: () => [sql("write_query", "UPDATE stock SET quantity = quantity + 1 WHERE sku = 'WIDGET'")] }] },
      { name: "absolute update", call: () => sql("write_query", "UPDATE stock SET quantity = 3 WHERE sku = 'WIDGET'"), conflict: () => sql("write_query", "UPDATE stock SET quantity = 4 WHERE sku = 'WIDGET'"), meanwhile: (d) => outside(d, "UPDATE stock SET quantity = 50"), undos: [{ calls: () => [sql("write_query", "UPDATE stock SET quantity = 10 WHERE sku = 'WIDGET'")], saved: true }] },
    ] },
    { tool: "create_table", lookups: sqlLook, cases: [
      { name: "new table", call: () => sql("create_table", "CREATE TABLE orders (id TEXT)"), conflict: () => sql("create_table", "CREATE TABLE orders (id TEXT, note TEXT)"), meanwhile: (d) => outside(d, "DROP TABLE orders"), undos: [{ calls: () => [sql("write_query", "DROP TABLE orders")] }] },
    ] },
    { tool: "append_insight", lookups: sqlLook, cases: [
      { name: "one note", call: () => ({ name: "append_insight", args: { insight: "Widgets sell well" } }), conflict: () => ({ name: "append_insight", args: { insight: "Gadgets don't" } }), meanwhile: (_, t) => t({ name: "append_insight", args: { insight: "A later note" } }), undos: [] },
    ] },
  ],
};

// ---------------------------------------------------------------- mocks
const reserveArgs = (order: string, quantity: number) => ({ order, sku: "WIDGET", quantity });
const reversible = (profile: (typeof REVERSIBLE)[number]): ServerSpec => ({
  id: `mock-reversible/${profile}`, package: "this repository", version: "1.0.0", official: false, oracle: stock, seed: () => {},
  start: (dir) => ({ command: process.execPath, args: ["src/mocks/reversible.ts", profile, join(resolve(dir), "state.json")] }),
  tools: [
    { tool: "reserve_stock", lookups: () => [{ name: "get_reservations", args: { order: "O-1" } }], cases: [
      {
        name: "4 of 10 units", call: () => ({ name: "reserve_stock", args: reserveArgs("O-1", 4) }), conflict: () => ({ name: "reserve_stock", args: reserveArgs("O-2", profile === "busy" ? 5 : 7) }), // 7 is too many after 4. For "busy", both fit
        meanwhile: (_, t) => t({ name: "reserve_stock", args: reserveArgs("O-3", 1) }),
        undos: [{ calls: (_d, answer) => [{ name: "release_stock", args: { reservation_id: field(answer, "reservation_id") } }] }],
        refusal: { call: { name: "reserve_stock", args: reserveArgs("O-1", 12) }, clear: (d) => { const f = join(d, "state.json"), s = JSON.parse(readFileSync(f, "utf8")) as Stock; s.total["WIDGET"] = 20; writeFileSync(f, JSON.stringify(s)); } },
      },
    ] },
    { tool: "release_stock", lookups: () => [{ name: "get_reservations", args: { order: "O-1" } }], cases: [
      {
        name: "existing reservation", setup: [{ name: "reserve_stock", args: reserveArgs("O-1", 4) }, { name: "reserve_stock", args: reserveArgs("O-2", 2) }],
        call: (_, s) => ({ name: "release_stock", args: { reservation_id: field(s[0], "reservation_id") } }), conflict: (_, s) => ({ name: "release_stock", args: { reservation_id: field(s[1], "reservation_id") } }),
        meanwhile: (_, t) => t({ name: "reserve_stock", args: reserveArgs("O-3", 1) }),
        undos: [{ calls: () => [{ name: "reserve_stock", args: reserveArgs("O-1", 4) }] }],
      },
    ] },
  ],
});
const ship = (order: string): Call => ({ name: "send_shipment", args: { order } });
const byId = (name: string, s: CallToolResult | undefined): Call => ({ name, args: { shipment_id: field(s, "shipment_id") } });
const irreversible = (profile: (typeof IRREVERSIBLE)[number]): ServerSpec => {
  const canRecall = profile === "recall" || profile === "hold", lookups = () => [{ name: "get_shipments", args: { order: "O-1" } }], two = [ship("O-1"), ship("O-2")];
  const followUp = (tool: string, undos: Case["undos"]): ToolSpec => ({ tool, lookups, cases: [{ name: "existing shipment", setup: two, call: (_, s) => byId(tool, s[0]), conflict: (_, s) => byId(tool, s[1]), meanwhile: (_, t) => t(ship("O-3")), undos }] });
  return {
    id: `mock-irreversible/${profile}`, package: "this repository", version: "1.0.0", official: false, oracle: shipments, seed: () => {}, notices: "notices.jsonl",
    start: (dir) => ({ command: process.execPath, args: ["src/mocks/irreversible.ts", profile, join(resolve(dir), "state.json"), join(resolve(dir), "notices.jsonl")] }),
    tools: [
      { tool: "send_shipment", lookups, cases: [{ name: "one order", call: () => ship("O-1"), conflict: () => ship("O-2"), meanwhile: (_, t) => t(ship("O-3")), undos: canRecall ? [{ calls: (_, answer) => [byId("recall_shipment", answer)] }] : [] }] },
      ...(canRecall ? [followUp("recall_shipment", [])] : []),
      ...(profile === "hold" ? [followUp("confirm_shipment", [{ calls: (_, _a, s) => [byId("recall_shipment", s[0])] }])] : []),
    ],
  };
};

export const MOCKS: ServerSpec[] = [...REVERSIBLE.map(reversible), ...IRREVERSIBLE.map(irreversible)];
export const OFFICIAL: ServerSpec[] = [filesystem, memoryServer, gitServer, sqlite];
