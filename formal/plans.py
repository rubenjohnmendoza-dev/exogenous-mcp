"""Has TLC check every plan in data/plans.json with Plan.tla, and compares the result with the TypeScript checker.

  python formal/plans.py        writes data/plans-tlc.json. Fails if a verdict, a state count or a trace length differs.
"""
import json, re, shutil, subprocess, sys, tempfile, time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from run import JAR, ROOT, java

INV = ["AtMostOnce", "ApprovalFirst", "RightResult", "NoPhantom", "NoFalseNotice", "NothingLeft", "Complete", "BudgetHolds"]
SPEC = (ROOT / "formal/Plan.tla").read_text("utf8")


def tla(v):
    if isinstance(v, bool): return "TRUE" if v else "FALSE"
    return f'"{v}"' if isinstance(v, str) else str(v)


def check(p):
    steps = ",\n  ".join("[" + ", ".join(f"{k} |-> {tla(v)}" for k, v in s.items()) + "]" for s in p["steps"])
    d = Path(tempfile.mkdtemp(prefix="plan-"))
    try:
        (d / "Plan.tla").write_text(SPEC, "utf8")
        (d / "MC.tla").write_text(f"---- MODULE MC ----\nEXTENDS Plan\nTheSteps == <<\n  {steps} >>\n====\n", "utf8")
        (d / "MC.cfg").write_text(f"SPECIFICATION Spec\nCONSTANTS\n  Steps <- TheSteps\n  Budget = {p['budget']}\n  Capped = {tla(p['cap'])}\n" + "".join(f"INVARIANT {i}\n" for i in INV) + "CHECK_DEADLOCK FALSE\n", "utf8")
        t = time.time()
        out = subprocess.run([java(), "-Xmx700m", "-XX:+UseSerialGC", "-cp", str(JAR), "tlc2.TLC", "-workers", "1", "-noGenerateSpecTE", "-metadir", "s", "MC"], cwd=d, capture_output=True, text=True, encoding="utf8", timeout=300).stdout
        secs = time.time() - t
    finally: shutil.rmtree(d, ignore_errors=True)
    bad, stats = re.search(r"Invariant (\w+) is violated", out), re.findall(r"(\d+) states generated, (\d+) distinct states found, (\d+) states left", out)
    safe = "No error has been found" in out
    if not (bad or safe) or not stats: raise RuntimeError(out[-1500:])
    trace = len(re.findall(r"(?m)^State \d+:", out)) if bad else None
    same = safe == p["safe"] and (int(stats[-1][1]) == p["states"] if safe else trace == p["depth"])
    return dict(id=p["id"], safe=safe, distinct=int(stats[-1][1]), generated=int(stats[-1][0]), traceLength=trace, invariant=bad[1] if bad else None, seconds=round(secs, 1), typescript=dict(safe=p["safe"], states=p["states"], depth=p["depth"], invariant=p.get("invariant")), agrees=same)


if __name__ == "__main__":
    plans = json.loads(Path(sys.argv[1] if len(sys.argv) > 1 else ROOT / "data/plans.json").read_text("utf8"))
    with ThreadPoolExecutor(8) as ex: out = list(ex.map(check, plans))
    if len(sys.argv) < 2: (ROOT / "data/plans-tlc.json").write_text(json.dumps(out, indent=1) + "\n", "utf8", newline="\n")
    print(f"{sum(r['agrees'] for r in out)} of {len(out)} plans: TLC and the TypeScript checker agree. {sum(r['safe'] for r in out)} safe, {sum(not r['safe'] for r in out)} not. {sum(r['distinct'] for r in out):,} distinct states")
    for r in out:
        if not r["agrees"]: print("DIFFERENT", r)
    sys.exit(0 if all(r["agrees"] for r in out) else 1)
