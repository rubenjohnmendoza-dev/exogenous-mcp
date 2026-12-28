"""Breaks the specification on purpose, one rule at a time, in throwaway copies. TLC must find a counterexample each time."""
import re
from run import SPEC, cfg, tlc

SMALL = dict(children=2, budget=4, grant=2, crashes=0, partitions=0)
# name, what is broken, [(text, replacement)], invariant that must fail, configuration
VARIANTS = [
    ("01-no-spawn-gate", "A child may create a child with any rights", [("SpawnAllowed(p, scope) == child[p].may /\\ scope \\subseteq child[p].scope", "SpawnAllowed(p, scope) == TRUE")], "ScopeNeverGrows", SMALL),
    ("02-no-approval", "The order is shipped without waiting for a person", [("  /\\ op \\in NeedsApproval => i \\in approved\n", "")], "ApprovalFirst", SMALL),
    ("03-server-forgets-keys", "The server doesn't recognise a repeated key", [("IF HasKey(r.op) /\\ result[r.i][r.op] # \"none\"", "IF FALSE")], "AtMostOnce", SMALL),
    ("04-skip-compensation", "An order is closed as aborted without undoing anything", [("  /\\ \\A f \\in Fwd : log[i][f] \\in {\"none\", \"failed\"} \\/ log[i][Undo(f)] = \"done\"\n", "")], "NoOrphanedReservation", SMALL),
    ("05-ignore-partition", "A server that can't be reached is taken as a failed call", [("/\\ SetLog(i, op, \"unknown\")", "/\\ SetLog(i, op, IF Server(op) \\in part THEN \"failed\" ELSE \"unknown\")")], "NoOrphanedReservation", {**SMALL, "partitions": 1}),
    ("06-ship-before-charge", "The visible step comes before a step that can still fail", [('Plan  == <<"reserve", "charge", "ship">>', 'Plan  == <<"reserve", "ship", "charge">>')], "NoPhantomCompensation", {**SMALL, "budget": 6, "grant": 3}),
    ("07-budget-returned-on-death", "The full grant of a dead child goes back to the pool", [("  /\\ child' = [child EXCEPT ![c].st = \"dead\", ![c].budget = 0]\n  /\\ UNCHANGED <<saga, log, approved, up, pool, spent,", "  /\\ child' = [child EXCEPT ![c].st = \"dead\", ![c].budget = 0]\n  /\\ pool' = pool + Grant\n  /\\ UNCHANGED <<saga, log, approved, up, spent,")], "CallsWithinBudget", {**SMALL, "children": 3}),
    ("08-trust-stale-lookup", "\"Nothing found\" is taken as proof that nothing happened", [("       /\\ seen # \"none\"\n", "")], "NoOrphanedReservation", SMALL),
    ("09-retry-refund-without-key", "A refund is sent automatically although the server can't deduplicate it", [("  /\\ HasKey(Undo(f))\n  /\\ SetLog", "  /\\ SetLog")], "AtMostOnce", {**SMALL, "budget": 6, "grant": 3, "refund_key": False}),
    ("10-refusals-not-remembered", "The server forgets a refusal, so a late copy of the request can still work", [("/\\ result' = [result EXCEPT ![r.i][r.op] = \"no\"] /\\ Answer(r, \"no\") /\\ UNCHANGED eff", "/\\ Answer(r, \"no\") /\\ UNCHANGED <<result, eff>>")], "NoOrphanedReservation", SMALL),
    ("11-restart-forgets-open-calls", "After a crash, calls without an answer are treated as never sent", [('IF log[i][op] = "pending" THEN "unknown" ELSE', 'IF log[i][op] = "pending" THEN "none" ELSE')], "AuditComplete", {**SMALL, "crashes": 1}),
    ("12-gateway-trusts-child", "The gateway lets a child send a call that the orchestrator never asked for", [("  /\\ log[i][op] \\in {\"pending\", \"unknown\"} /\\ saga[i] \\notin Terminal\n  /\\ child'", "  /\\ child'")], "ApprovalFirst", SMALL),
    ("13-ship-before-charge-prompt-news", "Like 06, but the counterparty can only react while the shipment still stands", [('Plan  == <<"reserve", "charge", "ship">>', 'Plan  == <<"reserve", "ship", "charge">>'), ("  /\\ f \\in Observable /\\ eff[i][f] > 0 /\\", "  /\\ f \\in Observable /\\ Live(f, i) > 0 /\\")], "NoPhantomCompensation", {**SMALL, "budget": 6, "grant": 3}),
]


def broken(edits):
    s = SPEC.read_text("utf8")
    for a, b in edits:
        assert s.count(a) == 1, f"the text to break must occur exactly once: {a[:60]!r} ({s.count(a)})"
        s = s.replace(a, b)
    return s


def run_variant(v):
    name, what, edits, target, conf = v
    # Only the target invariant is checked, so the trace shows the consequence and not an earlier symptom.
    # One worker makes the search breadth first, so the counterexample is as short as possible.
    r, log = tlc(name, broken(edits), cfg(**conf, invariants=[target], prop=None, symmetry=False), 1, heap="1g", timeout=100)
    # The same limits with the unbroken specification must pass, or the variant proves nothing.
    c, _ = tlc(name + "-control", SPEC.read_text("utf8"), cfg(**conf, invariants=[target], prop=None), 2, heap="1500m", timeout=100)
    return dict(r, what=what, target=target, caught=r["violated"] == target, control_passes=c["passed"], control_distinct=c["distinct"]), log
