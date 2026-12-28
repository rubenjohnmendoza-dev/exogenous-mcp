"""Turns a counterexample printed by TLC into a table of what changed in each step. Adds nothing that isn't in the log."""
import re

TOKEN = re.compile(r'\s*("(?:[^"\\]|\\.)*"|\|->|:>|@@|<<|>>|[\[\](){},]|-?\d+|\w+)')


def parse(text):
    toks, i = TOKEN.findall(text), 0
    def value():
        nonlocal i
        t = toks[i]; i += 1
        if t == "[":
            d = {}
            while toks[i] != "]":
                k = toks[i]; i += 2; d[k] = value()
                if toks[i] == ",": i += 1
            i += 1; return d
        if t == "(":
            d = {}
            while toks[i] != ")":
                k = value(); assert toks[i] == ":>"; i += 1; d[str(k)] = value()
                if toks[i] == "@@": i += 1
            i += 1; return d
        if t in ("{", "<<"):
            end, out = {"{": "}", "<<": ">>"}[t], []
            while toks[i] != end:
                out.append(value())
                if toks[i] == ",": i += 1
            i += 1; return tuple(out) if t == "<<" else sorted(out, key=show)
        return t.strip('"')
    return value()


def show(v):
    if isinstance(v, dict): return "(" + ", ".join(f"{k}: {show(x)}" for k, x in v.items()) + ")"
    if isinstance(v, tuple): return "<" + ", ".join(show(x) for x in v) + ">"
    if isinstance(v, list): return "{" + ", ".join(show(x) for x in v) + "}"
    return v


def flat(v, path):
    if isinstance(v, dict):
        for k, x in v.items(): yield from flat(x, f"{path}.{k}")
    else: yield path, v


def steps(log):
    """[(action, {variable path: value})] for each state in the log."""
    body = log[log.index("The behavior up to this point is:"):]
    out = []
    for m in re.finditer(r"State \d+: <(.*?)>\n(.*?)(?=\nState \d+: <|\n\n(?:\d|State|The|Finished)|\Z)", body, re.S):
        action = re.sub(r" line \d+, col.*", "", m[1])
        # [op |-> "ship", i |-> o1] becomes ship, o1. A "|" would also break the table.
        action = re.sub(r"\[(\w+ \|-> [^\]]*)\]", lambda r: re.sub(r'\w+ \|-> "?(\w+)"?', r"\1", r[1]), action)
        vals = {}
        for v in re.split(r"(?m)^/\\ ", m[2]):
            if " = " in v:
                name, text = v.split(" = ", 1)
                vals.update(flat(parse(text), name.strip()))
        out.append((action, vals))
    return out


def markdown(log):
    s = steps(log)
    lines = ["| Step | Action | What changed |", "|---|---|---|"]
    for n, (action, now) in enumerate(s, 1):
        if n == 1: lines.append("| 1 | Start | Nothing has happened yet |"); continue
        before = s[n - 2][1]
        diff = []
        for k, v in now.items():
            old = before.get(k)
            if old == v: continue
            if isinstance(v, list) and isinstance(old, list):
                diff += [f"`{k}`: added **{show(x)}**" for x in v if x not in old] + [f"`{k}`: removed {show(x)}" for x in old if x not in v]
            else: diff.append(f"`{k}`: {show(old) if old is not None else '-'} → **{show(v)}**")
        lines.append(f"| {n} | `{action}` | {'<br>'.join(diff)} |")
    return "\n".join(lines), len(s)
