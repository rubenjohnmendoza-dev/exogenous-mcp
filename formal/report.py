"""Fills the tables in docs/formal-model.md from results.json, and compares results.json with the logs.  python formal/report.py [--check]"""
import hashlib, json, re, sys
from run import HERE, ROOT, SPEC, facts

R = json.loads((HERE / "results.json").read_text("utf8"))
DOC = ROOT / "docs/formal-model.md"
n = lambda x: f"{x:,}"


def limits(c):
    p = [f"{c.get('intents', 1)} order{'s' if c.get('intents', 1) > 1 else ''}", f"{c['children']} children", f"budget {c['budget']}", f"{c['crashes']} crash", f"{c['partitions']} partition"]
    return ", ".join(p) + (", explicit message loss" if c.get("loss") else "") + (", refunds have no key" if c.get("refund_key") is False else "")


def tables():
    t = {}
    t["safe"] = "| Run | Limits | Result | States generated | Distinct states | Depth | Time |\n|---|---|---|---|---|---|---|\n" + "\n".join(
        f"| [{r['name']}](../formal/logs/{r['name']}.log) | {limits(r['limits'])} | {'**No error found**' if r['passed'] else 'FAILED: ' + str(r['violated'] or r['exit'])} | {n(r['generated'])} | {n(r['distinct'])} | {r['depth']} | {r['seconds']:.0f} s |" for r in R["safe"])
    t["liveness"] = "| Run | Result | Distinct states | Time |\n|---|---|---|---|\n" + "\n".join(
        f"| [{r['name']}](../formal/logs/{r['name']}.log) | {'**No error found**' if r['passed'] else 'Violated, as expected'} | {n(r['distinct'])} | {r['seconds']:.0f} s |" for r in R["liveness"])
    t["sabotage"] = "| Variant | What was broken | Invariant that failed | Steps in the trace | Distinct states searched | Unbroken control |\n|---|---|---|---|---|---|\n" + "\n".join(
        f"| [{r['name']}](counterexamples/{r['name']}.md) | {r['what']} | {'`' + r['violated'] + '`' if r['caught'] else 'NOT CAUGHT'} | {r.get('trace_states', '-')} | {n(r['distinct'])} | {'Passes' if r['control_passes'] else 'FAILS'} |" for r in R["sabotaged"])
    orders = list(dict.fromkeys(r["name"] for r in R["orders"]))
    cell = lambda o, k: next("**Safe**" if r["safe"] else f"`{r['violated']}`" for r in R["orders"] if r["name"] == o and len(r["visible"]) == k)
    t["orders"] = "| Order of steps | Only shipping is visible | Charge and shipping are visible |\n|---|---|---|\n" + "\n".join(f"| {o} | {cell(o, 1)} | {cell(o, 2)} |" for o in orders)
    t["witnesses"] = "| TLC reaches a state where... | Found after |\n|---|---|\n" + "\n".join(f"| {r['reaches']} | {n(r['distinct'])} distinct states |" for r in R["witnesses"] if r["reached"])
    return t


def logs_differ():
    """Every number in results.json that has a log is read from that log again."""
    bad = []
    for r in R["safe"] + R["liveness"] + R["sabotaged"]:
        f = facts((HERE / "logs" / (("sabotage-" if "caught" in r else "") + r["name"] + ".log")).read_text("utf8").replace("\r\n", "\n"))
        bad += [f"{r['name']}: {k} is {v} in the log and {r[k]} in results.json" for k, v in f.items() if r[k] != v]
    return bad


def main():
    s = DOC.read_text("utf8").replace("\r\n", "\n"); new = s
    for k, v in tables().items():
        new, c = re.subn(rf"(<!-- {k} -->)\n.*?(<!-- /{k} -->)", lambda m: m[1] + "\n" + v + "\n" + m[2], new, flags=re.S)
        assert c == 1, k
    if R["spec_sha256"] != hashlib.sha256(SPEC.read_text("utf8").encode()).hexdigest(): sys.exit("results.json belongs to another version of the specification. Run check.py again")
    if bad := logs_differ(): sys.exit("\n".join(bad))
    if "--check" in sys.argv and new == s: print(f"docs/formal-model.md matches results.json, and that matches all {len(R['safe'] + R['liveness'] + R['sabotaged'])} logs")
    if "--check" in sys.argv: sys.exit("docs/formal-model.md doesn't match results.json" if new != s else 0)
    DOC.write_text(new, "utf8", newline="\n")


if __name__ == "__main__": main()
