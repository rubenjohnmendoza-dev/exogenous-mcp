# Postmortem: mistakes that the checks caught, and one they didn't

Date: 28 December 2026 | Project: Exogenous-safe MCP orchestration

## Context

The project measures how tools behave, checks plans against that, and then tests the plans with faults. Each part could be wrong and still give convincing numbers. Four times, it was.

## What failed

**1. The first probe run blamed servers for my mistakes.** It counted clean refusals in a race as wrong results, compared error texts word for word, and looked in the wrong file for `write_file`.

**2. The repair kept a retry that it shouldn't have.** If a prompt repeat of a tool was harmless, the plan sent the call again without looking. But the probe had shown that a *late* repeat of the same tools does harm.

**3. A safety net had no test.** If the repair gives up although a safe plan exists, a full search should notice. I broke that search on purpose, and no test failed.

**4. The grading missed one kind of harm.** In the held-out scenario `h14`, the annotation arm repeated an undo that a tool wrongly declares as idempotent. Stock appeared from nowhere, and the run was graded as free of harm.

## How I diagnosed it

1. Surprising rows were read next to their evidence. "Wrong" races turned out to be one success and one polite refusal.
2. Before freezing the method, I compared the policy for the probe's review rows with what the code did. They disagreed.
3. The sabotage check: 55 of 56 broken versions were caught at the time, and this was the one that wasn't.
4. I noticed it while reading the results after the held-out run was finished. No automatic check found it.

## Options considered

What to do about the grading, after the held-out set had been used:

| Option | Pros | Cons |
|---|---|---|
| Grade the same runs again | One table | The rules change after the result is known |
| Say nothing | Simple | The table is too kind to one arm |
| **Keep the result, add the measure, write new scenarios, run them once** | Both results can be compared, and nothing is hidden | More work, and two tables to explain |

## Decision and trade-offs

- The first probe run stays in the Git history. The mistakes are listed in the [method](probe-method.md#changes), and all data was collected again.
- A tool that does harm on a late repeat is never retried blindly. Some plans now look first when they wouldn't need to.
- The first held-out table still says 17 of 30 for the annotation arm, with a note next to it that this is too kind.

## Fix

The new measure is called "not restored". On twelve new scenarios it caught the annotation arm in `k01`. The system didn't change between the two sets. The safety net now has a test, and all 58 broken versions in that check are caught.

## What I would do differently

- Compare the whole state before and after in the grading from the start, not only the effects I expect.
- Write the expected result of each trial down before running the probe.
- Give the grading its own sabotage checks before the held-out run. They were there, but only for the kinds of harm I had thought of.

## Evidence

- [Probe method and its changes](probe-method.md#changes), [Phase C method and its changes](phase-c-method.md#changes), [results](phase-c-results.md)
- Sabotage checks: [the probe](../test/mutate.ts), [the repair and benchmark](../test/mutate-plan.ts), [the specification](../formal/sabotage.py)
