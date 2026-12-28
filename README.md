# Exogenous-safe MCP orchestration

An AI agent reserves stock, charges a customer and ships a parcel through three tool servers. Then something fails halfway. Undoing the steps isn't enough if somebody outside has already acted on one of them.

**Work in progress.** Three of four phases are done:

| Phase | Question | Status |
|---|---|---|
| A | Is there a safe design, and what breaks it? | Done: [formal model](docs/formal-model.md), checked with TLC |
| B | What do real tool servers do when calls are repeated, lost, raced or undone? | Done: [probe results](docs/probe-results.md) |
| C | Can a workflow be checked against those contracts, repaired, and carried out safely? | Done: [repair and benchmark](docs/phase-c-results.md) |
| D | Packaging, handover guide, case study | Not started |

The mediator is a research prototype. It hasn't been used in production.

## Results so far

**Phase A.** TLC found no error in the safe design, within small limits, and found a counterexample for all 13 versions that I broke on purpose. If outsiders can react to the charge as well as to the shipment, none of the six step orders is safe.

**Phase B.** I probed 23 write tools on four official MCP servers.

- No tool accepts an idempotency key. 22 of 23 have a lookup that notices the effect.
- Every `idempotentHint: true` held for a prompt repeat. None held for a late one.
- When two agents each start their own server, `edit_file` can report success twice and lose one edit.

**Phase C.** A checker looks for a way in which a workflow can go wrong. The repair answers each counterexample with one guard, until the plan is safe or no safe plan exists. A mediator then carries the plan out. On 30 held-out workflows with injected faults, three runs each:

<!-- summary_heldout -->
|  | Naive retry | Annotations | Contracts | **Repaired** |
| --- | --- | --- | --- | --- |
| Scenarios without harm (95% interval) | 2 of 30 (2–21%) | 17 of 30 (39–73%) | 25 of 30 (66–93%) | 28 of 30 (79–98%) |
| Runs | 90 | 90 | 90 | 90 |
| Duplicate effects | 45 | 12 | 6 | 6 |
| Lost effects | 0 | 1 | 0 | 0 |
| Phantom compensation | 0 | 6 | 9 | 0 |
| Left behind | 33 | 0 | 0 | 0 |
| Without approval | 45 | 15 | 0 | 0 |
| Wrong race results | 3 | 3 | 0 | 0 |
| Not restored | not measured | not measured | not measured | not measured |
| False blocks | 0 | 12 | 6 | 9 |
| Unknown outcomes | 0 | 27 | 9 | 9 |
| Approvals asked | 0 | 93 | 48 | 30 |
<!-- /summary_heldout -->

This table misses one kind of harm by the annotation arm. A second set with a stricter measure is in the [results](docs/phase-c-results.md#held-out-benchmark).

## How Phase C works

```mermaid
flowchart LR
  P[Probe data<br/>Phase B] --> C[Contract of each tool]
  W[Workflow] --> K{Checker:<br/>can it go wrong?}
  C --> K
  K -->|counterexample| R[Repair:<br/>one operator]
  R --> K
  K -->|no operator left, and a full<br/>search finds nothing| N[No safe plan:<br/>not started]
  K -->|safe| T[TLC checks<br/>the same plan]
  T --> M[Mediator]
  M -->|order, approval, lookup, key,<br/>undo, budget| S[MCP servers]
  M -->|unknown, or an undo failed| H[A person]
```

## Honest limits

- The same author wrote the system, the workflows and the faults. The held-out sets are new runs, not independent tests.
- The mediator still books twice if a lookup is out of date for longer than it assumes, or if the network delivers a call twice to a server without keys.
- A workflow without a safe plan isn't started, even if it would have gone well.
- The checks are bounded, and the contracts hold only for the probed versions and arguments.
- More in the [threat model](docs/threat-model.md) and the [results](docs/phase-c-results.md#limits).

## Run it

Needs Node 24 or later, and [uv](https://docs.astral.sh/uv/) for the two Python servers. For the formal model, see [its page](docs/formal-model.md#run-it).

```sh
npm ci --ignore-scripts
(cd servers/git && uv sync --no-build)
(cd servers/sqlite && uv sync --no-build)

npm test                              # about a minute
npm run mutate                        # breaks the probe in 47 places, several minutes
node src/probe/run.ts --mocks         # probe the mock servers only
npm run report -- --check             # do the tables match the raw data?
node src/bench/run.ts dev             # the fault benchmark on the development scenarios
node test/mutate-plan.ts              # breaks Phase C in 58 places
```

`npm run probe` collects all data again. It takes about ten minutes, and refuses to start while `data/probe-raw.jsonl` exists.

## Files

- [docs/probe-method.md](docs/probe-method.md) and [docs/phase-c-method.md](docs/phase-c-method.md): both committed before the data
- [docs/threat-model.md](docs/threat-model.md)
- [data/contracts.csv](data/contracts.csv), [mismatches.csv](data/mismatches.csv), [review.csv](data/review.csv), [probe-raw.jsonl](data/probe-raw.jsonl)
- [src/mocks](src/mocks): the two mock servers and the counterparty
- [src/probe](src/probe): harness, state oracles and contract rules
- [src/plan](src/plan): capabilities, checker, repair and mediator
- [src/bench](src/bench): scenarios, faults, grading and report
- [formal](formal): two TLA+ specifications and TLC logs
