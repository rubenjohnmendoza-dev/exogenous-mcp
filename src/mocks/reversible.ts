/** mock-reversible: invented stock reservations. Usage: node reversible.ts <profile> <state file>
 *  Each profile is one way in which a server can keep or break its promises. */
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { closeSync, openSync, rmSync } from "node:fs";
import { fail, object, ok, serve, sleep, Store } from "./store.ts";

export const REVERSIBLE = ["honest", "no-key", "ignores-key", "forgetful", "racy", "undo-fails", "undo-twice", "slow", "busy"] as const;
export type ReversibleProfile = (typeof REVERSIBLE)[number];
interface Reservation { id: string; order: string; sku: string; quantity: number }
export interface Stock { total: Record<string, number>; reservations: Reservation[]; released: Reservation[]; next: number; keys: Record<string, { id?: string; refused?: string }> }
export const FULL: Stock = { total: { WIDGET: 10 }, reservations: [], released: [], next: 1, keys: {} };

if (import.meta.main) {
  const [profile, file] = process.argv.slice(2) as [ReversibleProfile, string];
  const db = new Store<Stock>(file, FULL), memory: Stock["keys"] = {};
  const hasKey = ["honest", "ignores-key", "forgetful"].includes(profile);
  const text = { type: "string" };
  const tools: Tool[] = [
    {
      name: "reserve_stock", description: "Reserve units for an order.",
      inputSchema: object({ order: text, sku: text, quantity: { type: "integer" }, ...(hasKey ? { idempotency_key: { type: "string", description: "A repeat with the same key is applied once." } } : {}) }, ["order", "sku", "quantity"]),
      // "ignores-key" lies on purpose. "no-key" and "slow" declare nothing.
      ...(profile === "no-key" || profile === "slow" ? {} : { annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: profile === "ignores-key" } }),
    },
    { name: "release_stock", description: "Release a reservation.", inputSchema: object({ reservation_id: text }, ["reservation_id"]), annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true } },
    ...(profile === "no-key" ? [] : [{ name: "get_reservations", description: "Show the reservations of an order.", inputSchema: object({ order: text }, ["order"]), annotations: { readOnlyHint: true } }]),
  ];

  const reserve = (s: Stock, a: Record<string, unknown>): { id?: string; refused?: string } => {
    const quantity = Number(a["quantity"]), sku = String(a["sku"]);
    const free = (s.total[sku] ?? 0) - s.reservations.filter((r) => r.sku === sku).reduce((n, r) => n + r.quantity, 0);
    if (quantity > free) return { refused: "OUT_OF_STOCK" };
    const id = `r${s.next++}`;
    s.reservations.push({ id, order: String(a["order"]), sku, quantity });
    return { id };
  };
  const answer = (r: { id?: string; refused?: string }) => (r.id ? ok({ reservation_id: r.id }) : fail(r.refused!));

  await serve(`mock-reversible-${profile}`, tools, async (tool, a) => {
    if (tool === "get_reservations" && profile !== "no-key") return ok({ reservations: db.read().reservations.filter((r) => r.order === a["order"]) });
    if (tool === "release_stock") {
      if (profile === "undo-fails") return fail("RELEASE_FAILED");
      return db.change((s) => {
        const r = s.reservations.find((x) => x.id === a["reservation_id"]);
        if (r) { s.reservations = s.reservations.filter((x) => x !== r); s.released.push(r); return ok({ released: r.id }); }
        const before = s.released.find((x) => x.id === a["reservation_id"]);
        if (!before) return fail("NOT_FOUND");
        if (profile === "undo-twice") s.total[before.sku]! += before.quantity; // the bug: units appear from nowhere
        return ok({ released: before.id });
      });
    }
    if (tool !== "reserve_stock") return fail("NO_SUCH_TOOL");
    if (profile === "slow") await sleep(300);
    if (profile === "busy") {
      // Not a bug: it takes one call at a time and says so.
      const mark = `${file}.busy`;
      try { closeSync(openSync(mark, "wx")); } catch { return fail("BUSY"); }
      try { await sleep(80); return answer(db.change((s) => reserve(s, a))); } finally { rmSync(mark, { force: true }); }
    }
    if (profile === "racy") {
      // The bug: decide on an old copy, wait, and write it back.
      const s = db.read(), r = reserve(s, a);
      await sleep(80);
      if (r.id) db.change((now) => { const id = `r${now.next++}`; now.reservations.push({ ...s.reservations.at(-1)!, id }); r.id = id; });
      return answer(r);
    }
    const key = hasKey && profile !== "ignores-key" && typeof a["idempotency_key"] === "string" ? a["idempotency_key"] : undefined;
    return db.change((s) => {
      const seen = key && (profile === "forgetful" ? memory : s.keys)[key];
      if (seen) return answer(seen);
      const r = reserve(s, a);
      if (key && profile === "honest") s.keys[key] = r;
      if (key && profile === "forgetful" && r.id) memory[key] = r; // forgets refusals, and everything on a restart
      return answer(r);
    });
  });
}
