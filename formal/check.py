"""Runs the whole formal check and writes results.json, logs/ and ../docs/counterexamples/.

  python formal/check.py                   everything
  python formal/check.py --quick           without the three longest runs. Writes nothing, and compares with results.json
  python formal/check.py --only NAME ...   only these large runs. Writes nothing, and compares with results.json
"""
import hashlib, itertools, json, os, platform, sys
from concurrent.futures import ThreadPoolExecutor
from run import HERE, ROOT, SAFETY, SPEC, cfg, tlc
from sabotage import SMALL, VARIANTS, broken, run_variant
from trace import markdown

TEXT = SPEC.read_text("utf8")
WITNESSES = {"NeverCommits": "an order is completed", "NeverAborts": "an order is undone, refund included", "NeverManual": "an order goes to a person", "NeverReacts": "the counterparty reacts",
             "NeverLateCommit": "an effect happened, but the orchestrator doesn't know", "NeverGrandchild": "a child creates a child", "NeverContended": "two orders want the last unit, and one loses"}
LARGE = [  # one after another, because each uses most of the processor
    ("safe-1-faults", "One order, one crash, one partition, message loss as its own step", dict(children=2, budget=4, grant=2, crashes=1, partitions=1, loss=True)),
    ("safe-2-delegation", "One order, three children, larger budget, one crash, one partition", dict(children=3, budget=6, grant=3, crashes=1, partitions=1)),
    ("safe-3-contention", "Two orders for one unit, one crash", dict(intents=2, children=2, budget=6, grant=3, crashes=1, partitions=0)),
    ("safe-4-refund-without-key", "The payment server can't deduplicate refunds", dict(children=2, budget=6, grant=3, crashes=1, partitions=1, refund_key=False)),
]


CPUS = os.cpu_count() or 2


def differences(new, old):
    """A finished search must find exactly the same states. A search that stops at an error does so only with one worker."""
    same = ["name", "passed", "violated"] + (["generated", "distinct"] if new["passed"] or new["workers"] == 1 else [])
    return [f"{new['name']}: {k} is {new[k]}, recorded is {old[k]}" for k in same if new[k] != old[k]]


def compare(out):
    old, bad, n = json.loads((HERE / "results.json").read_text("utf8")), [], 0
    if old["spec_sha256"] != out["spec_sha256"]: bad.append("results.json belongs to another version of the specification")
    for k in ("witnesses", "sabotaged", "orders", "liveness", "safe"):
        by = {(r["name"], *r.get("visible", [])): r for r in old[k]}
        for r in out[k]: bad += differences(r, by[(r["name"], *r.get("visible", []))]); n += 1
    print(f"{n} runs compared with results.json: " + ("the same" if not bad else "DIFFERENT")); print(*bad, sep="\n", end="")
    return not bad


def large(names=None):
    for name, what, c in LARGE:
        if names is None or name in names:
            r, log = tlc(name, TEXT, cfg(**c), min(14, CPUS), heap="7g", timeout=5000); print(r, flush=True); yield dict(r, what=what, limits=c), log


def save(name, log): (HERE / "logs").mkdir(exist_ok=True); (HERE / "logs" / f"{name}.log").write_text(log, "utf8", newline="\n")


def main():
    quick = "--quick" in sys.argv
    if "--only" in sys.argv:
        names = sys.argv[sys.argv.index("--only") + 1:]; runs = [r for r, _ in large(names)]
        ok = compare(dict(spec_sha256=hashlib.sha256(TEXT.encode()).hexdigest(), witnesses=[], sabotaged=[], orders=[], liveness=[], safe=runs))
        sys.exit(0 if ok and names and len(runs) == len(names) and all(r["passed"] for r in runs) else 1)
    out = dict(spec_sha256=hashlib.sha256(TEXT.encode()).hexdigest(), tlc=None, computer=f"{platform.system()} {platform.release()}, 16 threads", witnesses=[], sabotaged=[], orders=[], liveness=[], safe=[])
    def witness(w):
        c = {**SMALL, **({"budget": 6, "grant": 3} if w in ("NeverGrandchild", "NeverContended") else {}), **({"intents": 2} if w == "NeverContended" else {})}
        r, _ = tlc(w, TEXT, cfg(**c, invariants=[w], prop=None), 1, heap="1g", timeout=600)
        return dict(r, reaches=WITNESSES[w], reached=r["violated"] == w)
    def order(o, seen):
        t = broken([('Plan  == <<"reserve", "charge", "ship">>', "Plan  == <<" + ", ".join(f'"{x}"' for x in o) + ">>")])
        r, _ = tlc(" > ".join(o), t, cfg(children=2, budget=6, grant=3, crashes=0, partitions=0, observable=seen), 1, heap="1g", timeout=600)
        return dict(r, visible=list(seen), safe=r["passed"])
    def liveness(fair):
        r, log = tlc("liveness" if fair else "liveness-without-fairness", TEXT, cfg(children=2, budget=4, grant=2, crashes=1, partitions=1, invariants=["TypeOK"], prop="EveryOrderEnds", spec="FairSpec" if fair else "Spec", symmetry=False), 4, timeout=1200)
        if not quick: save(r["name"], log)
        return r
    with ThreadPoolExecutor(min(7, CPUS)) as ex:
        w = [ex.submit(witness, x) for x in WITNESSES]
        s = [ex.submit(run_variant, v) for v in VARIANTS]
        o = [ex.submit(order, p, seen) for seen in (("ship",), ("charge", "ship")) for p in itertools.permutations(("reserve", "charge", "ship"))]
        l = [ex.submit(liveness, f) for f in (True, False)]
        out["witnesses"] = [x.result() for x in w]; out["orders"] = [x.result() for x in o]; out["liveness"] = [x.result() for x in l]
        docs = ROOT / "docs/counterexamples"; docs.mkdir(parents=True, exist_ok=True)
        for v, x in zip(VARIANTS, s):
            r, log = x.result(); out["sabotaged"].append(r)
            if not quick: save("sabotage-" + r["name"], log)
            if quick or not r["caught"]: continue
            table, n = markdown(log); r["trace_states"] = n
            edits = "\n\n".join("```diff\n" + "\n".join("- " + z for z in a.strip("\n").split("\n")) + ("\n" + "\n".join("+ " + z for z in b.strip("\n").split("\n")) if b.strip() else "") + "\n```" for a, b in v[2])
            (docs / f"{r['name']}.md").write_text(f"# {r['name']}\n\n**Broken rule:** {r['what']}.\n\n**Invariant violated:** `{r['target']}`. TLC found it after {r['distinct']:,} distinct states. The unbroken specification passes with the same limits ({r['control_distinct']:,} distinct states).\n\nWhat was changed:\n\n{edits}\n\nThe counterexample, {n} states long. The table is made from TLC's output, which is in [the log](../../formal/logs/sabotage-{r['name']}.log).\n\n{table}\n", "utf8", newline="\n")
    for r, log in large(["safe-4-refund-without-key"] if quick else None):
        if not quick: save(r["name"], log)
        out["safe"].append(r)
    out["tlc"] = (HERE / "logs/liveness.log").read_text("utf8").split("\n")[0]
    out["invariants"] = SAFETY + ["OnlyDelegatedCalls", "deadlock"]
    if not quick: (HERE / "results.json").write_text(json.dumps(out, indent=2) + "\n", "utf8", newline="\n")
    ok = ((not quick or compare(out)) and all(x["reached"] for x in out["witnesses"]) and all(x["caught"] and x["control_passes"] for x in out["sabotaged"]) and out["liveness"][0]["passed"] and out["liveness"][1]["violated"] == "Temporal" and all(x["passed"] for x in out["safe"]))
    print(f"witnesses {sum(x['reached'] for x in out['witnesses'])}/{len(out['witnesses'])}, sabotaged caught {sum(x['caught'] and x['control_passes'] for x in out['sabotaged'])}/{len(out['sabotaged'])}, liveness {[(x['passed'], x['violated'], x['distinct'], x['seconds']) for x in out['liveness']]}, safe {sum(x['passed'] for x in out['safe'])}/{len(out['safe'])}")
    print("safe orders:", [(x["name"], x["visible"]) for x in out["orders"] if x["safe"]])
    sys.exit(0 if ok else 1)


if __name__ == "__main__": main()
