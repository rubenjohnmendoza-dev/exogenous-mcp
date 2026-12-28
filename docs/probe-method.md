# Probe method

Committed before any tool was called on any server. Later changes are listed at the end with a reason.

**Known beforehand:** I had read the source of the four official servers and listed their tools, including their annotations. That was needed to check them for safety and to write valid arguments. No tool had been called.

## Question

What does each write tool really do when a call is repeated, loses its answer, collides with another call, or is undone? And does that match what its annotations say?

## Servers

| Server | Version, pinned by hash in a lockfile | Status |
|---|---|---|
| `@modelcontextprotocol/server-filesystem` | 2.6.0 | Official |
| `@modelcontextprotocol/server-memory` | 2.2.4 | Official |
| `mcp-server-git` | 2026.12.25 | Official |
| `mcp-server-sqlite` | 2025.4.25 | Official, archived by the MCP project |
| `mock-reversible`, 7 profiles | this repository | Invented stock reservations |
| `mock-irreversible`, 4 profiles | this repository | Invented shipments, with a simulated counterparty |

**No other open-source server is probed.** It would need its own security review, and the official ones already give 23 write tools.

**Sandbox:** every trial gets a new folder under `.sandbox/` in this repository and a new server process. All data is invented. The servers' source has no code that opens a network connection. That was read, not enforced by the operating system.

## How a trial works

A real MCP client talks to the server over stdio. Between them sits a transport that can **drop an answer** or **send the same message twice**.

An **oracle** reads the state without asking the server: files, the memory file, `git` commands, or the database file. Times and commit hashes are left out of the state, because they differ on every run. One exception: the notes of `append_insight` exist only inside the server, so they are read through it.

- `S0` is the state before the call, `S1` after one call, `S2` after the trial.
- **"Extra effect"** means `S2` differs from `S1`.
- A tool is **probed** only if the baseline call succeeds and `S1` differs from `S0`. Otherwise it is reported as not probed.
- Every trial runs 3 times, and each race runs 10 times. If repeats of a trial disagree, the field says `varies` and the row goes to a person.

Inputs for each tool (setup, arguments, conflicting pair, lookups and undos to try) are in `src/probe/specs.ts`. Some tools have more than one case, because the result depends on the arguments. **A field takes the worst case.**

## Trials

| ID | Trial | What is done | What is recorded |
|---|---|---|---|
| B | Baseline | One call | `S1`, the answer, what was added, appended, changed or removed |
| D | Duplicate delivery | The same message, with the same request ID, is delivered twice | Extra effect? |
| T | Timeout after commit | The answer is dropped. The oracle waits until the effect is there. Then the client retries with a new request ID | Was the effect there without an answer? Extra effect? What does the retry answer? |
| L | Late duplicate | One call, then somebody else changes the same thing, then the first call arrives again | Does it change the state? |
| K1 | Same key | Two calls with the same key | Extra effect? |
| K2 | Different keys | Two calls with different keys, otherwise the same | Must give two effects. If not, the key can't be tested |
| K3 | Same key after a restart | As K1, with a server restart in between | Extra effect? |
| K4 | Refusal, then the same key | The call is refused, the reason disappears, and the same call arrives again | Does it work now? |
| R1 | Race in one server | Two conflicting calls at the same time | Final state and answers, against both serial orders |
| R2 | Race between two servers | The same, from two server processes on the same data | The same |
| Q | Lookup | Each read tool on the list, before and after the effect | Does its answer change? Does the state stay the same? |
| U1 | Undo | The effect, then the undo | Is the state `S0` again? |
| U2 | Undo twice | The undo is sent again | Extra effect? |
| U3 | Undo with a lost answer | The answer to the undo is dropped, then it is retried | Is the state `S0` again? |
| O1 | Early visibility | The counterparty looks as soon as it is told something | Was the effect already committed? |
| O2 | Undo after a reaction | The counterparty looks, then the effect is undone | Does its reaction remain? |
| O3 | Undo before a reaction | The effect is undone, then the counterparty looks | Does it react? |

K trials need a key parameter. A parameter counts if its name matches `idempotency`, `dedup`, `request_id` or `client_token`. O trials need the simulated counterparty, so they run only on `mock-irreversible`.

The counterparty is a small program that acts only when the harness tells it to look. That makes the order of events repeatable. It reacts to each shipment notice that hasn't been withdrawn by the time it looks.

## Rules for the contract

No model and no person sets these fields. The code in `src/probe/infer.ts` does.

| Field | Rule |
|---|---|
| `accepts_idempotency_key` | `true` if there is a key parameter, K1 has no extra effect and K2 has one. `false` if there is no such parameter or K1 has an extra effect. `untestable` if K2 has no extra effect |
| `has_outcome_lookup` | `true` if a tool on the list answers differently after the effect, and doesn't change the state |
| `has_compensation_or_undo` | `true` if an undo on the list brings back exactly `S0` in every case. `partial` if in some cases |
| `duplicate_effect_on_retry_without_key` | `true` if D or T has an extra effect in any case |
| `duplicate_effect_on_retry_with_key` | `true` if K1 has an extra effect. `n/a` without a key parameter |
| `late_duplicate_changes_state` | `true` if L changes the state in any case |
| `key_survives_restart` | `true` if K3 has no extra effect. `n/a` unless the key is accepted |
| `remembers_refusals` | `true` if the call in K4 is refused again. `n/a` unless the key is accepted |
| `serializable_under_concurrency` | From R1. `true` if state and answers match a serial order in every race. `partial` if only the state always does. `false` if the state doesn't in at least one race |
| `serializable_across_processes` | The same, from R2 |
| `undo_repeat_safe` | `true` if U2 and U3 have no extra effect. `n/a` without an undo |
| `externally_observable_before_commit` | From O1. `unknown` without a counterparty |
| `compensation_recall_safe` | `true` if there is an undo and no reaction remains in O2 and O3. `false` if one does. `unknown` without a counterparty, `n/a` without an undo |
| `retry_answer` | What the retry in T answers: `same`, `different` or `error` |

A race that never goes wrong in 10 tries is **not proof** that it can't.

## Comparing with annotations

| Declared | Contradicted if |
|---|---|
| `idempotentHint: true` | D or T has an extra effect in any case |
| `idempotentHint: false` | Never. If no extra effect was seen, the row is listed as "safer than declared" |
| `destructiveHint: false` | The baseline call removes something, or changes it in a way that isn't an addition at the end |
| `readOnlyHint: true` | The call changes the state |

An annotation that is missing is reported as missing. The defaults in the MCP specification (`destructiveHint: true`, `idempotentHint: false`) are not counted as a claim.

## Rows for a person

These are listed in the results and never decided by the code:

1. An undo that needs information the caller must have saved before.
2. Two tools that behave the same in D and T but declare different `idempotentHint` values.
3. Every contradicted `destructiveHint`, because the specification doesn't define "destructive update" exactly.
4. Every field that says `varies`, `partial` or `untestable`.
5. A tool whose `idempotentHint: true` holds, but whose late duplicate changes the state.

## Checking the probe itself

- The true contract of all 11 mock profiles is written down in a test. The inferred contract must equal it.
- One profile lies: it declares `idempotentHint: true` and duplicates. It must be reported.
- A sabotage script breaks the harness and the rules one at a time. A test must fail each time.

## Order of work

1. This file.
2. Mock servers, harness, rules and tests. Development runs use only the mocks.
3. One run against all servers, saved as `data/probe-raw.jsonl`.
4. Contracts and tables, made from that file by code.

If the harness turns out to have a mistake after step 3, the whole run is repeated, and the change is listed here.

## Changes

**Before the data was collected** (development used only the mocks):

1. A `slow` profile was added to `mock-reversible`, which commits 300 ms late. It shows that the harness waits for a commit. There are now 8 reversible profiles and 12 in total.
2. The `no-key` profile no longer has a lookup. Without that, no mock tested the answer "has no lookup".
3. **R2 is skipped for `append_insight`.** Its notes live in the memory of one process, so two processes share nothing. The field says `n/a`.
4. The harness stops a server process at once when a trial ends. The state has settled by then.

**After the first run, which is kept in the history of `data/probe-raw.jsonl`.** I compared the surprising rows with their evidence and found three mistakes in the probe, not in the servers. All data was collected again.

5. **A clean refusal in a race was counted as a wrong result.** `edit_file` and `git_add` noticed the other call, refused with an error and changed nothing. The rule for R1 and R2 is now: `true` if state and answers match a serial order in every race. `partial` if in some races a call was refused with an error and the state is exactly what the other call does alone. `false` for anything else. The mock profile `busy` was added to test this, so there are now 9 reversible profiles and 13 in total.
6. **Errors were compared word for word.** Two servers that both refuse the same call, in different words or with a random file name in the message, looked like a difference. Now two errors count as the same answer.
7. **The lookup for `write_file` read the wrong file** in the case that overwrites an existing one, so the tool seemed to have no lookup.
8. The starting files are prepared once for each server and copied for each trial. This only saves time.
