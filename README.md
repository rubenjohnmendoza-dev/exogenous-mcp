# Exogenous-safe MCP orchestration

An AI agent reserves stock, charges a customer and ships a parcel through three tool servers. Then something fails halfway. Undoing the steps isn't enough if somebody outside has already acted on one of them.

**Work in progress.** Two of four phases are done:

| Phase | Question | Status |
|---|---|---|
| A | Is there a safe design, and what breaks it? | Done: [formal model](docs/formal-model.md), checked with TLC |
| B | What do real tool servers do when calls are repeated, lost, raced or undone? | Done: [probe results](docs/probe-results.md) |
| C | Can a plan be checked against those contracts, and repaired? | Not started |
| D | Write-up, threat model, handover guide | Not started |

Nothing here protects a running system yet.

## Results so far

**Phase A.** TLC found no error in the safe design, within small limits, and found a counterexample for all 13 versions that I broke on purpose. If outsiders can react to the charge as well as to the shipment, none of the six step orders is safe.

**Phase B.** I probed 23 write tools on four official MCP servers.

- No tool accepts an idempotency key. 22 of 23 have a lookup that notices the effect.
- Every `idempotentHint: true` held for a prompt repeat. None held for a late one.
- When two agents each start their own server, `edit_file` can report success twice and lose one edit.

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
```

`npm run probe` collects all data again. It takes about ten minutes, and refuses to start while `data/probe-raw.jsonl` exists.

## Files

- [docs/probe-method.md](docs/probe-method.md): trials and rules, committed before the data
- [data/contracts.csv](data/contracts.csv), [mismatches.csv](data/mismatches.csv), [review.csv](data/review.csv), [probe-raw.jsonl](data/probe-raw.jsonl)
- [src/mocks](src/mocks): the two mock servers and the counterparty
- [src/probe](src/probe): harness, state oracles and contract rules
- [formal](formal): the TLA+ specification and TLC logs
