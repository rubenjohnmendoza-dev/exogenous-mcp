/** mock-irreversible: invented shipments that a counterparty outside the system hears about.
 *  Usage: node irreversible.ts <profile> <state file> <notices file> */
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { appendFileSync } from "node:fs";
import { fail, object, ok, serve, sleep, Store } from "./store.ts";

export const IRREVERSIBLE = ["honest", "early-notice", "recall", "hold"] as const;
export type IrreversibleProfile = (typeof IRREVERSIBLE)[number];
interface Shipment { id: string; order: string; confirmed: boolean }
export interface Shipments { shipments: Shipment[]; next: number }

if (import.meta.main) {
  const [profile, file, noticesFile] = process.argv.slice(2) as [IrreversibleProfile, string, string];
  const db = new Store<Shipments>(file, { shipments: [], next: 1 }), text = { type: "string" };
  const tell = (kind: "shipped" | "recalled", id: string, order: string) => appendFileSync(noticesFile, JSON.stringify({ kind, id, order }) + "\n");
  const canRecall = profile === "recall" || profile === "hold";
  const tools: Tool[] = [
    { name: "send_shipment", description: "Send the goods for an order and tell the customer.", inputSchema: object({ order: text }, ["order"]), annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true } },
    { name: "get_shipments", description: "Show the shipments of an order.", inputSchema: object({ order: text }, ["order"]), annotations: { readOnlyHint: true } },
    ...(canRecall ? [{ name: "recall_shipment", description: "Undo a shipment.", inputSchema: object({ shipment_id: text }, ["shipment_id"]), annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true } }] : []),
    ...(profile === "hold" ? [{ name: "confirm_shipment", description: "Tell the customer. After this, the shipment can't be recalled.", inputSchema: object({ shipment_id: text }, ["shipment_id"]), annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true } }] : []),
  ];

  await serve(`mock-irreversible-${profile}`, tools, async (tool, a) => {
    if (tool === "get_shipments") return ok({ shipments: db.read().shipments.filter((s) => s.order === a["order"]) });
    if (tool === "send_shipment") {
      const order = String(a["order"]);
      if (profile === "early-notice") {
        const id = db.change((s) => `s${s.next++}`);
        tell("shipped", id, order); // the bug: the customer hears of it before it is true
        await sleep(250);
        db.change((s) => { s.shipments.push({ id, order, confirmed: true }); });
        return ok({ shipment_id: id });
      }
      const id = db.change((s) => { const id = `s${s.next++}`; s.shipments.push({ id, order, confirmed: profile !== "hold" }); return id; });
      if (profile !== "hold") tell("shipped", id, order);
      return ok({ shipment_id: id });
    }
    const id = String(a["shipment_id"]);
    if (tool === "recall_shipment" && canRecall) {
      const r = db.change((s) => { const x = s.shipments.find((y) => y.id === id); if (!x || (profile === "hold" && x.confirmed)) return x; s.shipments = s.shipments.filter((y) => y !== x); return { ...x, gone: true }; });
      if (!r) return ok({ recalled: id });
      if (!("gone" in r)) return fail("ALREADY_CONFIRMED");
      if (profile === "recall") tell("recalled", id, r.order);
      return ok({ recalled: id });
    }
    if (tool === "confirm_shipment" && profile === "hold") {
      const r = db.change((s) => { const x = s.shipments.find((y) => y.id === id); if (!x) return undefined; const first = !x.confirmed; x.confirmed = true; return { order: x.order, first }; });
      if (!r) return fail("NOT_FOUND");
      if (r.first) tell("shipped", id, r.order);
      return ok({ confirmed: id });
    }
    return fail("NO_SUCH_TOOL");
  });
}
