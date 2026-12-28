/** Stdio transport that can lose an answer or deliver a message twice. Faults are armed for one tool call at a time. */
import { StdioClientTransport, type StdioServerParameters } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";

export class FaultyTransport implements Transport {
  onclose?: () => void;
  onerror?: (e: Error) => void;
  onmessage?: Transport["onmessage"];
  private readonly inner: StdioClientTransport;
  private readonly lost = new Set<string | number>();
  /** Answers seen on the wire for each request ID, lost ones included. */
  readonly answers = new Map<string | number, number>();
  /** What the next tool call will suffer. */
  next: "nothing" | "lose-answer" | "deliver-twice" = "nothing";
  lastId: string | number | undefined;
  /** The answer that the client never got. Kept as evidence. */
  lostAnswer: JSONRPCMessage | undefined;
  constructor(p: StdioServerParameters) { this.inner = new StdioClientTransport(p); }

  async start(): Promise<void> {
    this.inner.onclose = () => this.onclose?.();
    this.inner.onerror = (e) => this.onerror?.(e);
    this.inner.onmessage = (m: JSONRPCMessage) => {
      if ("id" in m && !("method" in m) && m.id !== undefined) {
        const n = (this.answers.get(m.id) ?? 0) + 1;
        this.answers.set(m.id, n);
        if (this.lost.has(m.id)) { this.lostAnswer ??= m; return; }
        if (n > 1) return;
      }
      this.onmessage?.(m);
    };
    await this.inner.start();
  }
  async send(m: JSONRPCMessage): Promise<void> {
    const call = "method" in m && m.method === "tools/call" && "id" in m, fault = call ? this.next : "nothing";
    if (call) { this.next = "nothing"; this.lastId = m.id; }
    if (fault === "lose-answer" && call) { this.lost.add(m.id); this.lostAnswer = undefined; }
    await this.inner.send(m);
    if (fault === "deliver-twice") await this.inner.send(m);
  }
  /** The harness closes only after the state has settled, so there is nothing to wait for. */
  async close(): Promise<void> {
    if (this.inner.pid) try { process.kill(this.inner.pid, "SIGKILL"); } catch { /* it has already ended */ }
    await this.inner.close();
  }
}
