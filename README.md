# Exogenous-safe MCP orchestration

An AI agent ships a parcel, and then the booking is refused. It recalls the parcel, and every system looks right again. But the customer has already acted on the shipment. **Undoing a step doesn't undo what somebody outside did because of it.**

This project measures how MCP tools really behave, checks a workflow against that before it starts, repairs it, and carries it out. If no safe plan exists, it doesn't start.

It is a research prototype with invented data. It hasn't been used in production.

## Main results

On 30 held-out workflows with injected faults, on real server processes, three runs each:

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

- **Naive retry** sends again. **Annotations** trusts what tools declare about themselves. **Contracts** guards each step by its measured behaviour. **Repaired** also checks the plan as a whole.
- **The lead over the contracts arm is small.** It rests on four scenarios in two sets, and the intervals overlap.
- **The table misses one kind of harm** by the annotation arm. A second set with a stricter measure gives 0, 8, 11 and 12 of 12. Both are in the [results](docs/phase-c-results.md#held-out-benchmark).

## How it works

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

1. **[Formal model](docs/formal-model.md).** Is there a safe design, and what breaks it? TLC found no error in four large runs, with 35,483,952 distinct states together. It found a counterexample for all [13 versions that I broke on purpose](docs/counterexamples). If customers can react to the charge as well as to the shipment, none of the six step orders is safe.
2. **[Probe](docs/probe-results.md).** What do real tools do when calls are repeated, lost, raced or undone? 2,218 trials on 23 write tools of four official MCP servers and on mock servers:
   - **0 of 23** accept an idempotency key. 22 of 23 have a lookup that notices the effect.
   - Every `idempotentHint: true` held for a prompt repeat. A *late* repeat changed the state for **23 of 23** tools.
   - When two agents each start their own server, `edit_file` can report success twice and lose one edit. That was [already known upstream](docs/probe-results.md#prior-art-and-upstream-status).
3. **[Repair and benchmark](docs/phase-c-results.md).** A checker looks for a way in which the plan goes wrong, and one of 11 operators answers it. All 56 workflows were unsafe as given: 52 were repaired, and 4 have no safe plan. TLC agreed with the checker on all 112 plans.

There is no language model in the probe, the rules or the benchmark.

## Honest limits

- **The same author wrote the system, the workflows and the faults.** The held-out sets are new runs, not independent tests.
- **It still books twice** if a lookup is out of date for longer than it assumes, or if the network delivers a call twice to a server without keys.
- **It refuses a workflow without a safe plan,** even if it would have gone well. That happened in 2 of 56.
- **The checks are bounded, not proofs.** Two mediators at once were never checked.
- **Child agents** are checked in the model and as a tested library. The benchmark has none.
- **The contracts hold only for the probed versions and arguments,** on the one Windows computer where the data was collected.
- More in the [threat model](docs/threat-model.md) and the [results](docs/phase-c-results.md#limits).

## Run it

Needs Node 24 or later, Git, and [uv](https://docs.astral.sh/uv/) for the two Python servers.

```sh
npm ci --ignore-scripts
(cd servers/git && uv sync --no-build)
(cd servers/sqlite && uv sync --no-build)

npm run demo                          # one workflow: counterexamples, repair, and both plans on real servers
npm test                              # about a minute
npm run report -- --check             # do the probe tables match the raw data?
node src/bench/report.ts --check      # and the benchmark tables?
```

**Probe and benchmark:**

```sh
node src/probe/run.ts --mocks         # probe the mock servers only
node src/bench/run.ts dev             # the fault benchmark on the development scenarios
npm run mutate                        # breaks the probe in 47 places, several minutes
node test/mutate-plan.ts              # breaks Phase C in 58 places
```

`npm run probe` collects all data again. It takes about ten minutes, and refuses to start while `data/probe-raw.jsonl` exists. The held-out sets can't be run a second time by accident either.

**Formal model:** [download TLC](tools/README.md) first. It needs Java 11 or later, and Python 3.11 or later.

```sh
python formal/check.py --quick        # about a minute, compared with the recorded results
python formal/plans.py                # TLC on all 112 plans
python formal/check.py                # everything, about nine minutes on 16 threads
```

GitHub runs the tests, the quick check and the 112 plans on Linux for each push. The three longest TLC runs are in a [separate workflow](.github/workflows/tlc-large.yml), which is started by hand.

## Files

- **Read first:** [case study](case-studies/05-exogenous-safe-mcp.md), [postmortem](docs/postmortem.md), [handover guide for operations](docs/handover-guide.md), [60-second demo script](docs/demo-script.md)
- **Method, committed before the data:** [probe](docs/probe-method.md), [benchmark](docs/phase-c-method.md)
- **Data:** [contracts.csv](data/contracts.csv), [mismatches.csv](data/mismatches.csv), [review.csv](data/review.csv), [probe-raw.jsonl](data/probe-raw.jsonl), and the benchmark runs and traces in [data](data)
- **Code:** [mock servers](src/mocks), [probe](src/probe), [checker, repair and mediator](src/plan), [benchmark](src/bench)
- **[formal](formal):** two TLA+ specifications and the TLC logs

## License

[MIT](LICENSE). I built this with Claude Code: I set the question and the limits, approved each phase and decided what counted as done.
