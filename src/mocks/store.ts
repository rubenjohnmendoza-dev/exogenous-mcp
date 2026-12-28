/** A backend that outlives the server process, like a real one: one JSON file, changed under a lock. */
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolResult, type Tool } from "@modelcontextprotocol/sdk/types.js";
import { closeSync, existsSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";

export class Store<T> {
  readonly path: string;
  constructor(path: string, initial: T) { this.path = path; if (!existsSync(path)) this.write(initial); }
  read(): T { return JSON.parse(readFileSync(this.path, "utf8")) as T; }
  write(v: T): void { const t = `${this.path}.${process.pid}`; writeFileSync(t, JSON.stringify(v)); retry(() => renameSync(t, this.path)); }
  /** Read, change and write with nobody in between, also not another process. */
  change<R>(f: (v: T) => R): R {
    const lock = `${this.path}.lock`;
    retry(() => closeSync(openSync(lock, "wx")));
    try { const v = this.read(), r = f(v); this.write(v); return r; } finally { rmSync(lock, { force: true }); }
  }
}
function retry(f: () => void): void {
  for (let i = 0; ; i++) try { return f(); } catch (e) { if (i > 2000) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1); }
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
export const ok = (data: Record<string, unknown>): CallToolResult => ({ content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data });
export const fail = (code: string): CallToolResult => ({ content: [{ type: "text", text: code }], isError: true });
export const object = (properties: Record<string, object>, required: string[]): Tool["inputSchema"] => ({ type: "object", properties, required });

export async function serve(name: string, tools: Tool[], handle: (tool: string, args: Record<string, unknown>) => Promise<CallToolResult> | CallToolResult): Promise<void> {
  const s = new Server({ name, version: "1.0.0" }, { capabilities: { tools: {} } });
  s.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
  s.setRequestHandler(CallToolRequestSchema, async (r) => handle(r.params.name, r.params.arguments ?? {}));
  await s.connect(new StdioServerTransport());
}
