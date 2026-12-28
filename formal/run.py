"""Runs TLC and records what it says.  python formal/run.py [name ...]

Every number in results.json is read from TLC's own output. Raw logs are in formal/logs.
"""
import json, os, re, shutil, subprocess, sys, tempfile, time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
JAR = ROOT / "tools/tla2tools.jar"
SPEC = HERE / "Orchestration.tla"

SAFETY = ["TypeOK", "AtMostOnce", "NoOrphanedReservation", "ApprovalFirst", "CompensationComplete", "NoPhantomCompensation", "NoEscalation", "BudgetHolds", "AuditComplete", "StockHolds"]


def java():
    for c in [os.environ.get("JAVA_HOME", "") + "/bin/java", shutil.which("java"), *map(str, Path("C:/Program Files/Microsoft").glob("jdk-*/bin/java.exe"))]:
        if c and (Path(c).exists() or Path(c + ".exe").exists()): return c
    sys.exit("Java not found")


def cfg(intents=1, children=3, stock=1, budget=6, grant=3, crashes=1, partitions=1, observable=("ship",), refund_key=True, loss=False, invariants=SAFETY, prop="OnlyDelegatedCalls", spec="Spec", symmetry=True):
    names = lambda p, n: "{" + ", ".join(f"{p}{k}" for k in range(1, n + 1)) + "}"
    out = [f"SPECIFICATION {spec}", "CONSTANTS"]
    ids = [f"c{k}" for k in range(1, children + 1)] + [f"o{k}" for k in range(1, intents + 1)]
    out += [f"  {x} = {x}" for x in ids]
    out += [f"  Intents = {names('o', intents)}", f"  Children = {names('c', children)}", f"  Stock = {stock}", f"  Budget = {budget}", f"  Grant = {grant}",
            f"  MaxCrashes = {crashes}", f"  MaxPartitions = {partitions}", "  Observable = {" + ", ".join(f'"{x}"' for x in observable) + "}", f"  RefundHasKey = {str(refund_key).upper()}", f"  LossSteps = {str(loss).upper()}"]
    out += [f"INVARIANT {x}" for x in invariants]
    if prop: out.append(f"PROPERTY {prop}")
    if symmetry: out.append("SYMMETRY Symmetry")
    return "\n".join(out) + "\n"


def facts(log):
    """What a log says. Used on fresh output and on the stored logs."""
    stats = re.findall(r"([\d,]+) states generated, ([\d,]+) distinct states found, ([\d,]+) states left", log)
    depth = re.search(r"depth of the complete state graph search is (\d+)", log)
    bad = re.search(r"Error: (Invariant (\w+) is violated|Action property (\w+) is violated|Deadlock reached|Temporal propert[^\n]*violated)", log)
    num = lambda s: int(s.replace(",", ""))
    return dict(passed="No error has been found" in log, violated=(bad and (bad[2] or bad[3] or ("Deadlock" if "Deadlock" in bad[1] else "Temporal"))) or None,
                generated=num(stats[-1][0]) if stats else None, distinct=num(stats[-1][1]) if stats else None, queue=num(stats[-1][2]) if stats else None, depth=int(depth[1]) if depth else None)


def tlc(name, text, config, workers, heap="3g", timeout=1500):
    """Run in a throwaway folder. Returns the facts and the cleaned log."""
    d = Path(tempfile.mkdtemp(prefix="tlc-"))
    try:
        (d / "Orchestration.tla").write_text(text, "utf8"); (d / "Orchestration.cfg").write_text(config, "utf8")
        args = [java(), f"-Xmx{heap}", "-XX:+UseParallelGC", "-cp", str(JAR), "tlc2.TLC", "-workers", str(workers), "-noGenerateSpecTE", "-metadir", "states", "Orchestration"]
        t = time.time()
        try: p = subprocess.run(args, cwd=d, capture_output=True, text=True, encoding="utf8", timeout=timeout); raw, code = p.stdout + p.stderr, p.returncode
        except subprocess.TimeoutExpired as e: raw, code = (e.stdout or b"").decode("utf8", "replace") if isinstance(e.stdout, bytes) else (e.stdout or ""), "timeout"
        secs = time.time() - t
    finally:
        shutil.rmtree(d, ignore_errors=True)
    # Paths and process IDs of this computer don't belong in the log.
    log = re.sub(r"(?m)^(Parsing file ).*[\\/]([\w]+\.tla).*$", r"\1\2", raw.replace("\r\n", "\n"))
    log = re.sub(r"(?i)[a-z]:\\[^\s\"]*\\", "", re.sub(r"\[pid: \d+\]", "", log))
    return dict(name=name, exit=code, **facts(log), seconds=round(secs, 1), workers=workers), log
