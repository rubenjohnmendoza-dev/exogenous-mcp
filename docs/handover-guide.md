# Handover guide for operations

For the people who run the work, not the code.

**This is a research prototype.** It has no screen for operators and hasn't been used in production. This guide explains the decisions it makes and which of them stay with a person.

## What it does

An AI assistant carries out jobs with several steps in different systems, for example: reserve stock, book the sale, ship the parcel. Three parts keep that safe:

| Part | In plain words |
|---|---|
| **Checker** | Before anything starts, it looks for every way in which the job could go wrong: a lost answer, a crash, a refusal, a customer who reacts too early |
| **Repair** | For each problem it finds, it adds one safeguard, for example "ask a person first" or "ship last". Then it checks again |
| **Mediator** | It carries out the repaired plan, step by step, and writes everything down |

The rule behind it: **an undo can't take back what a customer has already done.** If a parcel is announced and then recalled, the customer may already have cancelled another order. So the step that customers see goes last.

## How a job can end

| Ending | Meaning | What to do |
|---|---|---|
| `completed` | All steps are done | Nothing |
| `undone` | A step was refused or a person said no. The earlier steps were taken back | Nothing, unless the job is still needed |
| `person` | It stopped because it couldn't be sure | **Check it.** See below |
| `refused to start` | No safe way was found. Nothing was sent | Do the job by hand, or change it. See [below](#when-it-refuses-to-start) |

## What needs a person

1. **Approval before a step that customers can see, or that can't be undone.** Check the order, the amount and the address in the original system. A careless yes is the one mistake it can't catch.
2. **An unknown outcome.** A call was sent, and no answer came back.
3. **An undo that failed,** or whose answer was lost and that can't be repeated safely.
4. **A job without a safe plan.**

## When it stops and asks you

| Message | What it means | What to do |
|---|---|---|
| `unknown: nobody knows if it happened` | There is no reliable way to look it up | Look in the system itself, or ask its owner |
| `unknown: nothing found, and that isn't proof` | The record may still be on its way | Wait, then look again before you do anything |
| `unknown: no answer after all tries` | It looked and tried again, and got no answer | Check whether the system works |
| `undo: failed` | An earlier step is still standing | Take it back by hand |
| `undo: no answer, and it can't be sent twice` | The undo may have worked. A second one would do harm | Check first. Never repeat it blindly |
| `undo: the old value wasn't saved` | It doesn't know what to restore | Find the old value, for example in a backup |
| `the old value can't be read` | It couldn't save the old value, so it didn't send this step | Check whether the system works. Earlier steps may still be standing |
| `no calls left` | The job used up its limit | See which steps are open. Ask why it needed so many |

**Check, then act.** The record lists each step that was sent, and what came back. A step that was sent without an answer *may have happened*. Don't send it again before you have looked.

## How to read a counterexample

A counterexample is a short story of how the job goes wrong. This one is from `npm run demo`:

> `NothingLeft` fails: ship: A person approves > ship: Send: works > book: Send: refused > ship: Nothing to undo here > Close the plan as undone

Read it from left to right: the shipment was approved and sent, the booking was refused, and nothing takes the shipment back. The job says "undone", but the parcel is on its way.

| Name | What went wrong |
|---|---|
| `AtMostOnce` | Something happened twice |
| `ApprovalFirst` | A step went out before a person agreed |
| `RightResult` | The result is wrong, for example the wrong old value was restored |
| `NoPhantom` | Something was taken back after a customer had acted on it |
| `NoFalseNotice` | A customer heard about something that never happened |
| `NothingLeft` | The job says "undone", but a step is still standing |
| `Complete` | The job says "completed", but a step is missing |
| `BudgetHolds` | It made more calls than allowed |

It is a story of what *could* happen, not a report of something that did.

## When it refuses to start

It has tried every allowed order of the steps and every choice of undos. In each one, something can go wrong. The reason names the step:

| Reason | What could help |
|---|---|
| "is seen by outsiders, and a later step can still be refused" | Ask whether the step can be held back until everything else is certain, for example a shipment that is only announced once it is confirmed |
| "tells outsiders before it is certain that it will happen" | Ask the vendor to send the notice later, or do this step by hand |

A refusal isn't a prediction. Two of the 56 test jobs would have gone well and were refused anyway. That is the price of being careful.

## Call the technical owner when

- the same system keeps giving unknown outcomes
- a tool or server was updated. Its behaviour has to be measured again before the plans can be trusted
- something happened twice. Note the order number and the time, and keep the record

## What it won't catch

- **A lookup that is out of date for longer than 400 ms.** It then believes that nothing happened, and may do it again.
- **A network that delivers one request twice** to a system that can't recognise repeats.
- **Work done outside of it,** by hand or by another tool.
- **A yes that should have been a no.**

## For the technical owner

- **Contracts belong to a version.** They hold for the exact server versions and arguments in the [probe results](probe-results.md). Pin the versions, and probe again after an update.
- **Measure the delay of each lookup** before you trust the 400 ms (`BOUND_MS` in [mediator.ts](../src/plan/mediator.ts)).
- **Keep the journal.** After a crash, it is the only record of what may have been sent. Nothing protects it against changes.
- **Run one mediator at a time.** Two at once were never checked.
- **Still to build before real use:** a screen for approvals and open cases, sign-in for the people who approve, alerts, and a protected journal.
