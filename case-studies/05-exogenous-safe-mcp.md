# Case study: when undoing a step isn't enough

Date: 28 December 2026

I directed this project with Claude Code. I set the question, the limits and what counted as done, and approved each phase. Claude Code wrote the specification, the code, the scenarios and the tests.

## Problem

An AI agent works through several systems: it reserves stock, books a sale and ships a parcel. The booking is refused, so it recalls the parcel. Every system now looks right. But the customer saw the shipment and has already cancelled another order.

A 2026 paper calls this [phantom compensation](https://arxiv.org/abs/2609.15397). It is one of several ways to go wrong in the middle of a job. Others are a lost answer, a repeat that arrives late, an undo that fails, and two agents that work at the same time.

An operations lead would ask:

1. Do the tools we connect to protect us from this?
2. Can we find out before the job starts?
3. What will it refuse, or hand to a person, without need?

## Constraints

- **Local and invented only.** No real accounts, customers or outside services.
- **No trust in what tools say about themselves.** Only observed behaviour counts.
- **No language model** in the probe, the rules or the benchmark. The results can be checked by running them again.
- **Method before data.** Scenarios and grading were committed before each held-out run.
- **No claim of proof.** The checks are bounded, and the text has to say so.

## Approach

| Phase | What was done |
|---|---|
| **A. Model** | A TLA+ specification of an order across three servers, with crashes, lost messages, child agents and an outside customer. TLC checks all the states within small limits |
| **B. Probe** | Each write tool of four official MCP servers was called, repeated, raced and undone. The state was read directly, without asking the server |
| **C. Repair and benchmark** | A checker finds a way in which a plan goes wrong. One of 11 operators answers it, until the plan is safe or no safe plan exists. A mediator then runs it on real servers with injected faults |

The [README](../README.md#how-it-works) has the diagram.

## Formal results

- **No error in the safe design** in four large runs, with 35,483,952 distinct states together. The largest had 24,102,510.
- **13 of 13 versions broken on purpose were caught,** each with a counterexample.
- **If customers can react to the charge as well as to the shipment, none of the six step orders is safe.** No clever order fixes that. The tool would need something new, such as a hold that customers don't see.

## Probe results

23 write tools of the official filesystem, memory, git and SQLite servers. With the mock servers, 2,218 trials.

| Official write tools that... | Count |
|---|---|
| accept an idempotency key | **0 of 23** |
| have a lookup that notices the effect | 22 of 23 |
| can be undone exactly, in every case tried | 18 of 23 |
| have an extra effect when a call is repeated at once | 4 of 23 |
| change the state when a repeat arrives late | **23 of 23** |

- **The hints on idempotency were honest, but narrow.** Each one held for a repeat right away. None held for a late one.
- **Work can be lost silently.** When two agents each started their own server, `edit_file` told both "success" in 3 of 10 races, and one edit was gone. That was [already known upstream](../docs/probe-results.md#prior-art-and-upstream-status), and the probe reproduced it.

## Benchmark results

30 held-out workflows on real server processes, three runs each. The same mediator ran all four arms, with different safeguards.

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

The grading missed a harmful undo by the annotation arm. I kept the table, added the measure "not restored", and ran twelve new scenarios once, without changing the system:

<!-- summary_heldout2 -->
|  | Naive retry | Annotations | Contracts | **Repaired** |
| --- | --- | --- | --- | --- |
| Scenarios without harm (95% interval) | 0 of 12 (0–24%) | 8 of 12 (39–86%) | 11 of 12 (65–99%) | 12 of 12 (76–100%) |
| Runs | 36 | 36 | 36 | 36 |
| Duplicate effects | 6 | 3 | 0 | 0 |
| Lost effects | 0 | 0 | 0 | 0 |
| Phantom compensation | 0 | 3 | 3 | 0 |
| Left behind | 33 | 0 | 0 | 0 |
| Without approval | 15 | 3 | 0 | 0 |
| Wrong race results | 0 | 0 | 0 | 0 |
| Not restored | 0 | 3 | 0 | 0 |
| False blocks | 0 | 0 | 0 | 0 |
| Unknown outcomes | 0 | 3 | 0 | 0 |
| Approvals asked | 0 | 39 | 15 | 12 |
<!-- /summary_heldout2 -->

- **Measuring the tools did most of the work.** That alone gives 25 of 30. Trusting their hints gives 17.
- **The repair adds the order of the steps.** That removed all phantom compensation, 9 cases in the first set and 3 in the second.
- **The lead over the contracts arm is small.** It rests on four scenarios, the intervals overlap, and in two of the four the harm is avoided by not starting.
- **It cost up to 3 ms** in the median for a whole workflow without faults. After a lost answer, it waits at least 400 ms to look twice.
- **Time saved:** [TBD]. That needs a baseline from a real team.

**Tests:** 94 pass. 105 of 105 broken versions of the code were caught, and 13 of 13 of the specification.

## What broke, and what I corrected

- **The first probe run blamed servers for three mistakes of mine.** I threw the data out, kept it in the history, and collected everything again.
- **The repair allowed a blind retry** where the probe had shown harm from late repeats. I found it before the method was frozen.
- **The grading was too kind to one arm.** See above.
- **A safety net had no test.** The sabotage check found it.

The [postmortem](../docs/postmortem.md) has the details.

## Handover notes

- **For operations:** the [guide](../docs/handover-guide.md) explains the endings, the counterexamples and what a person has to decide.
- **Most important habit:** when an outcome is unknown, look before anybody sends it again.
- **After each server update,** probe again. A contract belongs to one version.
- **Before real use:** build a screen for approvals, protect the journal, and measure how long each lookup can be out of date. None of this has been done.

## Honest limits

- **One author wrote the system, the workflows and the faults.** "Held out" means not run before, not independent. No outside person has checked them.
- **It still books twice in two of the 42 held-out workflows:** when a lookup is out of date for longer than 400 ms (`h19`), and when the network delivers a call twice to a server without keys (`h27`).
- **It refuses jobs that would have gone well:** `d10` and `h23`.
- **Bounded checks aren't proofs.** Two mediators at once were never checked.
- **Child agents are only checked in the model and as a library.** The benchmark has none.
- **Small and local.** Four servers, short workflows, and data collected on one Windows computer.

## Links

- Code and data: [README](../README.md)
- [Formal model](../docs/formal-model.md), [probe results](../docs/probe-results.md), [benchmark results](../docs/phase-c-results.md), [threat model](../docs/threat-model.md)
- [60-second demo script](../docs/demo-script.md)
