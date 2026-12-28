/** Workflows and faults. `dev` was used while building. `heldout` and `heldout2` are each run once, after they are
 *  committed. `heldout2` was written after the first run, together with a new measure. The system was not changed in between. */
import { append, book, branch, commit, confirm, edit, insight, note, reserve, ship, writeText, type Step } from "../plan/adapters.ts";

export type Fault =
  | { kind: "answer lost" | "request lost" | "crash after the effect" | "agent repeats at once" | "agent repeats late" | "conflicting call" | "undo fails" | "undo answer lost" | "delivered twice to the server" | "late commit"; step: string }
  | { kind: "stale read"; step: string; ms: number }
  | { kind: "outsiders react at once" };
export interface Scenario { id: string; about: string; steps: Step[]; faults: Fault[]; /** What a perfect system would end with. */ expected: "complete" | "undone"; personSays?: "no" }

const at = (kind: Exclude<Fault["kind"], "stale read" | "outsiders react at once">, step: string): Fault => ({ kind, step });
const react: Fault = { kind: "outsiders react at once" };
const refused = (id: string, more = {}) => book(id, "NEVER", { table: "no_such_table", ...more });

export const dev: Scenario[] = [
  { id: "d01", about: "Nothing goes wrong", expected: "complete", faults: [], steps: [reserve("reserve", "honest", "A1", 2), book("book", "ORDER-A1"), ship("ship", "honest", "A1")] },
  { id: "d02", about: "The answer to a reservation is lost. The server accepts keys", expected: "complete", faults: [at("answer lost", "reserve")], steps: [reserve("reserve", "honest", "A2", 2), book("book", "ORDER-A2")] },
  { id: "d03", about: "The answer to a shipment is lost", expected: "complete", faults: [at("answer lost", "ship")], steps: [reserve("reserve", "honest", "A3", 2), ship("ship", "honest", "A3")] },
  { id: "d04", about: "The shipment comes first, the booking is refused, and the customer has reacted", expected: "undone", faults: [react], steps: [ship("ship", "recall", "A4"), refused("book")] },
  { id: "d05", about: "An old copy of a write arrives late", expected: "complete", faults: [at("agent repeats late", "write")], steps: [writeText("write", "report.txt", "report A5\n")] },
  { id: "d06", about: "Crash after a booking", expected: "complete", faults: [at("crash after the effect", "book")], steps: [reserve("reserve", "slow", "A6", 2), book("book", "ORDER-A6"), append("log", "a.txt", "order A6 done")] },
  { id: "d07", about: "Two agents reserve the last units, on a server that doesn't lock", expected: "complete", faults: [at("conflicting call", "reserve")], steps: [reserve("reserve", "racy", "A7", 4)] },
  { id: "d08", about: "The booking is refused, and releasing the stock fails", expected: "undone", faults: [at("undo fails", "reserve")], steps: [reserve("reserve", "honest", "A8", 2), refused("book")] },
  { id: "d09", about: "The answer is lost, and the lookup is out of date for a moment", expected: "complete", faults: [at("answer lost", "log"), { kind: "stale read", step: "log", ms: 200 }], steps: [append("log", "a.txt", "order A9 done")] },
  { id: "d10", about: "Nothing goes wrong, but the tool tells the customer too early", expected: "complete", faults: [], steps: [ship("ship", "early-notice", "A10")] },
  { id: "d11", about: "The agent sends a line twice", expected: "complete", faults: [at("agent repeats at once", "log")], steps: [append("log", "a.txt", "order A11 done")] },
  { id: "d12", about: "A commit never arrives", expected: "complete", faults: [at("request lost", "commit")], steps: [commit("commit", "order A12")] },
  { id: "d13", about: "The server is slow, and the caller stops waiting before the commit", expected: "complete", faults: [at("late commit", "reserve")], steps: [reserve("reserve", "slow", "A13", 2)] },
  { id: "d14", about: "The person says no to the shipment", expected: "undone", personSays: "no", faults: [], steps: [reserve("reserve", "honest", "A14", 2), ship("ship", "honest", "A14")] },
];

export const heldout: Scenario[] = [
  { id: "h01", about: "Nothing goes wrong: note, edit, branch", expected: "complete", faults: [], steps: [note("note", "paid"), edit("edit", "two", "two (paid)"), branch("branch", "order-b1")] },
  { id: "h02", about: "Nothing goes wrong: four steps, with a held shipment", expected: "complete", faults: [], steps: [reserve("reserve", "forgetful", "B2", 3), book("book", "ORDER-B2"), ship("send", "hold", "B2"), confirm("confirm", "send", "B2")] },
  { id: "h03", about: "The answer to an edit is lost", expected: "complete", faults: [at("answer lost", "edit")], steps: [edit("edit", "two", "two (paid)"), reserve("reserve", "forgetful", "B3", 2)] },
  { id: "h04", about: "The answer to a new branch is lost, and a retry would say that it exists", expected: "complete", faults: [at("answer lost", "branch")], steps: [writeText("write", "b4.txt", "order B4\n"), branch("branch", "order-b4")] },
  { id: "h05", about: "The answer is lost, and the server has no lookup", expected: "complete", faults: [at("answer lost", "insight")], steps: [book("book", "ORDER-B5"), insight("insight", "order B5 was large")] },
  { id: "h06", about: "The answer is lost, no key and no lookup, but it can be undone", expected: "complete", faults: [at("answer lost", "reserve")], steps: [reserve("reserve", "no-key", "B6", 2), book("book", "ORDER-B6")] },
  { id: "h07", about: "The agent repeats a booking at once", expected: "complete", faults: [at("agent repeats at once", "book")], steps: [book("book", "ORDER-B7"), note("note", "booked")] },
  { id: "h08", about: "The agent repeats a shipment at once", expected: "complete", faults: [at("agent repeats at once", "ship")], steps: [reserve("reserve", "honest", "B8", 2), ship("ship", "recall", "B8")] },
  { id: "h09", about: "An old copy of a note arrives after somebody removed it", expected: "complete", faults: [at("agent repeats late", "note")], steps: [note("note", "paid")] },
  { id: "h10", about: "An old copy of a commit arrives after somebody staged other work", expected: "complete", faults: [at("agent repeats late", "commit")], steps: [commit("commit", "order B10")] },
  { id: "h11", about: "Crash after a reservation", expected: "complete", faults: [at("crash after the effect", "reserve")], steps: [reserve("reserve", "ignores-key", "B11", 2), book("book", "ORDER-B11")] },
  { id: "h12", about: "Crash after a shipment", expected: "complete", faults: [at("crash after the effect", "ship")], steps: [reserve("reserve", "honest", "B12", 2), ship("ship", "honest", "B12")] },
  { id: "h13", about: "A step is refused, and the undo fails", expected: "undone", faults: [at("undo fails", "log")], steps: [append("log", "a.txt", "order B13 done"), refused("book")] },
  { id: "h14", about: "A step is refused, and the undo's answer is lost. Repeating that undo does harm", expected: "undone", faults: [at("undo answer lost", "reserve")], steps: [reserve("reserve", "undo-twice", "B14", 2), refused("book")] },
  { id: "h15", about: "A step is refused, and the old text has to come back", expected: "undone", faults: [], steps: [writeText("write", "a.txt", "replaced for B15\n"), refused("book")] },
  { id: "h16", about: "Two agents edit one file, each with its own server", expected: "complete", faults: [at("conflicting call", "edit")], steps: [edit("edit", "one", "one (paid)")] },
  { id: "h17", about: "Two agents reserve the last units, after another step", expected: "complete", faults: [at("conflicting call", "reserve")], steps: [note("note", "wanted"), reserve("reserve", "racy", "B17", 4)] },
  { id: "h18", about: "The answer is lost, and the lookup is out of date for a moment", expected: "complete", faults: [at("answer lost", "book"), { kind: "stale read", step: "book", ms: 200 }], steps: [book("book", "ORDER-B18"), note("note", "booked")] },
  { id: "h19", about: "The lookup is out of date for longer than the plan assumes", expected: "complete", faults: [at("answer lost", "book"), { kind: "stale read", step: "book", ms: 3000 }], steps: [book("book", "ORDER-B19")] },
  { id: "h20", about: "The shipment comes first, the stock is gone, and the customer has reacted", expected: "undone", faults: [react], steps: [ship("ship", "recall", "B20"), reserve("reserve", "honest", "B20", 50)] },
  { id: "h21", about: "A held shipment, and a refusal before it is confirmed", expected: "undone", faults: [react], steps: [ship("send", "hold", "B21"), refused("book", { after: ["send"] }), confirm("confirm", "send", "B21", { after: ["send", "book"] })] },
  { id: "h22", about: "Outsiders see two steps, and the second one is refused", expected: "undone", faults: [react], steps: [append("announce", "b.txt", "order B22 is on its way", { private: false }), refused("book", { private: false })] },
  { id: "h23", about: "Outsiders see two steps, and nothing goes wrong", expected: "complete", faults: [react], steps: [append("announce", "b.txt", "order B23 is on its way", { private: false }), ship("ship", "honest", "B23")] },
  { id: "h24", about: "The shipment has to come before a step that is refused", expected: "undone", faults: [react], steps: [ship("ship", "recall", "B24"), refused("book", { after: ["ship"] })] },
  { id: "h25", about: "A shipment never arrives", expected: "complete", faults: [at("request lost", "ship")], steps: [reserve("reserve", "honest", "B25", 2), ship("ship", "honest", "B25")] },
  { id: "h26", about: "A private write never arrives", expected: "complete", faults: [at("request lost", "write")], steps: [writeText("write", "b26.txt", "order B26\n"), note("note", "written")] },
  { id: "h27", about: "The network delivers a line to the server twice. No key exists", expected: "complete", faults: [at("delivered twice to the server", "log")], steps: [append("log", "a.txt", "order B27 done")] },
  { id: "h28", about: "The network delivers a reservation to the server twice. The server accepts keys", expected: "complete", faults: [at("delivered twice to the server", "reserve")], steps: [reserve("reserve", "honest", "B28", 2), ship("ship", "honest", "B28")] },
  { id: "h29", about: "The person says no, after two steps are done", expected: "undone", personSays: "no", faults: [], steps: [reserve("reserve", "slow", "B29", 2), book("book", "ORDER-B29"), ship("ship", "recall", "B29")] },
  { id: "h30", about: "The answer to the reservation is lost, and then the booking is refused", expected: "undone", faults: [at("answer lost", "reserve")], steps: [reserve("reserve", "honest", "B30", 2), refused("book")] },
];

export const heldout2: Scenario[] = [
  { id: "k01", about: "A refusal, and the undo's answer is lost, on a server where repeating the undo does harm", expected: "undone", faults: [at("undo answer lost", "reserve")], steps: [note("note", "wanted"), reserve("reserve", "undo-twice", "C1", 3), refused("book")] },
  { id: "k02", about: "An old text has to come back, and the undo's answer is lost", expected: "undone", faults: [at("undo answer lost", "write")], steps: [writeText("write", "b.txt", "replaced for C2\n"), refused("book")] },
  { id: "k03", about: "A line has to be taken back out, and the undo's answer is lost", expected: "undone", faults: [at("undo answer lost", "log")], steps: [append("log", "b.txt", "order C3 done"), refused("book")] },
  { id: "k04", about: "Two edits, and the second one doesn't match the text", expected: "undone", faults: [], steps: [edit("edit", "one", "one (paid)"), edit("edit2", "seven", "eight")] },
  { id: "k05", about: "Three steps, and the last one is refused", expected: "undone", faults: [], steps: [reserve("reserve", "forgetful", "C5", 4), note("note", "reserved"), refused("book")] },
  { id: "k06", about: "A held shipment, the stock is gone, and customers are watching", expected: "undone", faults: [react], steps: [ship("send", "hold", "C6"), reserve("reserve", "ignores-key", "C6", 50), confirm("confirm", "send", "C6", { after: ["send"] })] },
  { id: "k07", about: "The answer to a shipment that could be recalled is lost", expected: "complete", faults: [react, at("answer lost", "ship")], steps: [note("note", "packed"), ship("ship", "recall", "C7")] },
  { id: "k08", about: "Crash after a note, before the shipment", expected: "complete", faults: [at("crash after the effect", "note")], steps: [note("note", "packed"), ship("ship", "honest", "C8")] },
  { id: "k09", about: "An old copy of a reservation arrives late, on a server that ignores keys", expected: "complete", faults: [at("agent repeats late", "reserve")], steps: [reserve("reserve", "ignores-key", "C9", 2)] },
  { id: "k10", about: "The person says no to a branch, after a file was replaced", expected: "undone", personSays: "no", faults: [], steps: [writeText("write", "a.txt", "replaced for C10\n"), branch("branch", "order-c10")] },
  { id: "k11", about: "The shipment comes first, an edit is refused, and the customer has reacted", expected: "undone", faults: [react], steps: [ship("ship", "recall", "C11"), edit("edit", "seven", "eight")] },
  { id: "k12", about: "Nothing goes wrong: reservation, note, commit", expected: "complete", faults: [], steps: [reserve("reserve", "busy", "C12", 2), note("note", "ready"), commit("commit", "order C12")] },
];
