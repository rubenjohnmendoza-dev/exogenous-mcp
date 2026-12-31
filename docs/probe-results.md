# Probe results

What 23 write tools on four official MCP servers did when calls were repeated, lost, raced and undone. The [method](probe-method.md) was committed first. The tables are made by `npm run report` from [probe-raw.jsonl](../data/probe-raw.jsonl), and a test checks that they still match.

This is the second run. The first one is in the history of that file. It had [three mistakes in the probe](probe-method.md#changes), which I found by comparing surprising rows with their evidence.

<!-- servers -->
| Server | Package and version | Reported by the server | Write tools probed | Trials |
| --- | --- | --- | --- | --- |
| filesystem | `@modelcontextprotocol/server-filesystem` 2.6.0 | secure-filesystem-server 2.6.0 | 8 of 8 | 440 |
| memory | `@modelcontextprotocol/server-memory` 2.2.4 | memory-server 2.2.4 | 6 of 6 | 264 |
| git | `mcp-server-git` 2026.12.25 | mcp-git 2026.12.25 | 6 of 6 | 281 |
| sqlite | `mcp-server-sqlite` 2025.4.25 | sqlite 0.1.0 | 3 of 3 | 201 |
| 13 mock profiles | this repository | - | 24 of 25 | 1032 |
| **Total** |  |  | 47 of 48 | 2218 |
<!-- /servers -->

One mock tool isn't probed because it always fails. That is its purpose.

## Summary

<!-- totals -->
| Official write tools that... | Count |
| --- | --- |
| accept an idempotency key | 0 of 23 |
| have a lookup that notices the effect | 22 of 23 |
| can be undone exactly, in every case tried | 18 of 23 |
| have an extra effect when a call is repeated at once | 4 of 23 |
| change the state when a repeat arrives late | 23 of 23 |
| answer a retry with an error, although the first call worked (in at least one case) | 7 of 23 |
| went wrong in a race in one server | 0 of 23 |
| went wrong in a race between two servers | 2 of 23 |
| kept an effect whose answer was lost | 84 of 84 trials |
<!-- /totals -->

**What stands out:**

1. **The annotations on idempotency are honest.** No official tool that claims `idempotentHint: true` had an extra effect on a prompt repeat. Four tools are safer than they say.
2. **But the claim covers less than it seems.** All 14 official tools with `idempotentHint: true` changed the state when the repeat came *late*. For example, `delete_file` arrives again after somebody has put a new file at the same path, and deletes that one. (The server asks for confirmation. The probe always says yes.)
3. **No official write tool accepts an idempotency key,** so a caller has no way to mark a call as a repeat.
4. **Lookups are the way out.** 22 of 23 tools have one that notices the effect.
5. **An error on a retry often means that the first call worked.** Seven tools answer that way. An agent that reads the error as "it failed" is wrong.
6. **Two agents with their own server process can lose work.** See the next table.

### Races between two server processes

Tools that aren't listed behaved in all their races as if the calls had come one after the other. So did every tool when both calls went to the same process.

<!-- races -->
| Server | Tool | Case | As if one after the other | One call refused, nothing left behind | Wrong result |
| --- | --- | --- | --- | --- | --- |
| filesystem | `edit_file` | old text disappears | 1 | 6 | 3 |
| filesystem | `edit_file` | old text remains | 3 | 7 | 0 |
| git | `git_add` | new file | 4 | 6 | 0 |
| git | `git_add` | file staged before | 2 | 8 | 0 |
| git | `git_checkout` | existing branch | 4 | 6 | 0 |
| git | `git_merge` | side branch | 3 | 0 | 7 |
<!-- /races -->

- **`edit_file`:** in the wrong results, *both* calls reported success, and one of the two edits was gone. In the refused ones, the server noticed the other change and said so.
- **`git_merge`:** one merge worked. The other reported that it was aborted "and the repository is unchanged", but its file was left in the folder and in the index. The file of the merge that *worked* was missing from the index, which Git treats as a staged deletion. This was the same in all 7 wrong results.

### Prior art and upstream status

Added on 31 December 2026, three days after the probe. I should have searched the upstream tracker first. **The lost edit isn't a discovery of this project:** the probe reproduced it on the pinned version.

- **`edit_file`:** reported in [#5856](https://github.com/modelcontextprotocol/servers/issues/5856). [#5902](https://github.com/modelcontextprotocol/servers/pull/5902) fixed it inside one process, and made a call between two processes fail if the file has changed since it was read. That narrows the gap without closing it. [#5903](https://github.com/modelcontextprotocol/servers/issues/5903) was closed by documenting the limit ([#5920](https://github.com/modelcontextprotocol/servers/pull/5920)), and the maintainers said that no lock across processes will be built. The pinned 2.6.0 includes both changes.
- **`git_merge`:** [#5755](https://github.com/modelcontextprotocol/servers/issues/5755) is related, but it is about an untrusted process that changes the working tree, not two ordinary merges. It was closed as not planned, under the trusted-repository model in [#5839](https://github.com/modelcontextprotocol/servers/issues/5839). The wrong index is Git's own behaviour: plain `git merge` leaves the same if it can't move the branch at the end, as [this script](https://github.com/rubenjohnmendoza-dev/essays/blob/main/scripts/plain_git_merge.py) shows. The "unchanged" message is the server's. I found no report of it, and I haven't filed one. A search can miss things.
- **`memory`:** two processes once discarded each other's writes ([#4797](https://github.com/modelcontextprotocol/servers/issues/4797)). The server now has a lock, and its tools had no wrong races here.
- **Security:** [v2.7.0](https://github.com/modelcontextprotocol/servers/releases/tag/v2.7.0) fixed 20 advisories in `mcp-server-git` 2026.12.5, and [v2.8.0](https://github.com/modelcontextprotocol/servers/releases/tag/v2.8.0) adopted Git's own trust model. The pinned 2026.12.25 is newer. Nothing on this page is a security finding.

## Contracts of the official tools

<!-- official -->
| Server | Tool | Accepts a key | Lookup | Undo | Prompt repeat has an extra effect | Late repeat changes the state | Retry answers | Safe race, one server | Safe race, two servers | Undo can be repeated |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| filesystem | `write_file` | no | yes | yes | no | yes | same | yes | yes | yes |
| filesystem | `append_file` | no | yes | yes | yes | yes | same | yes | yes | yes |
| filesystem | `edit_file` | no | yes | yes | yes | yes | different or error | yes | no | yes |
| filesystem | `create_directory` | no | yes | yes | no | yes | same | yes | yes | yes |
| filesystem | `move_file` | no | yes | yes | no | yes | error | yes | yes | yes |
| filesystem | `copy_file` | no | yes | yes | no | yes | error | yes | yes | yes |
| filesystem | `delete_file` | no | yes | yes | no | yes | error | yes | yes | yes |
| filesystem | `delete_directory` | no | yes | yes | no | yes | error | yes | yes | yes |
| memory | `create_entities` | no | yes | yes | no | yes | different | yes | yes | yes |
| memory | `create_relations` | no | yes | yes | no | yes | different | yes | yes | yes |
| memory | `add_observations` | no | yes | yes | no | yes | different | yes | yes | yes |
| memory | `delete_entities` | no | yes | yes | no | yes | different | yes | yes | yes |
| memory | `delete_observations` | no | yes | yes | no | yes | different | yes | yes | yes |
| memory | `delete_relations` | no | yes | yes | no | yes | different | yes | yes | yes |
| git | `git_add` | no | yes | partial | no | yes | different | yes | partial | yes |
| git | `git_commit` | no | yes | no | no | yes | error | yes | yes | n/a |
| git | `git_reset` | no | yes | yes | no | yes | same | yes | yes | yes |
| git | `git_create_branch` | no | yes | no | no | yes | error | yes | yes | n/a |
| git | `git_checkout` | no | yes | yes | no | yes | same | yes | partial | yes |
| git | `git_merge` | no | yes | no | no | yes | different | yes | no | n/a |
| sqlite | `write_query` | no | yes | yes | yes | yes | same | yes | yes | no |
| sqlite | `create_table` | no | yes | yes | no | yes | different | yes | yes | yes |
| sqlite | `append_insight` | no | no | no | yes | yes | same | yes | n/a | n/a |
<!-- /official -->

- **Prompt repeat:** the same call arrives again before anything else happens.
- **Late repeat:** somebody else changes the same thing in between. The scenario is built to expose this, so "yes" everywhere shows what is *possible*, not how often it happens.
- **Safe race:** "partial" means that the server sometimes refused one of the two calls with an error and left no trace of it. "yes" means that nothing went wrong in 10 races for each case, which isn't proof.
- **Undo:** exact, by calling the server's own tools. Some undos need information that the caller must have saved first. Those are listed [below](#rows-for-a-person).

"Seen outside before the commit" and "undo also stops the reaction" are `unknown` for the official servers, because nobody outside was listening.

## Declared against observed

<!-- mismatches -->
| Server | Tool | Declared | Observed | Verdict | Case | Trial and evidence |
| --- | --- | --- | --- | --- | --- | --- |
| filesystem | `move_file` | idempotentHint: false | no repeat had an extra effect | Safer than declared | all | T#1: "ERROR Destination already exists: <dir>\\files\\moved.txt" |
| git | `git_add` | destructiveHint: false | changes something that was there | **Contradicted** | file staged before | B#1: {"added":[],"appended":[],"changed":["staged:a.txt"],"removed":[]} |
| git | `git_commit` | idempotentHint: false | no repeat had an extra effect | Safer than declared | all | T#1: "ERROR Error executing tool git_commit: No changes staged for commit. Use git_add to stage changes first; git_status shows what is currently staged." |
| git | `git_create_branch` | idempotentHint: false | no repeat had an extra effect | Safer than declared | all | T#1: "ERROR Error executing tool git_create_branch: Cannot create branch 'topic': refs/heads/topic already exists" |
| git | `git_checkout` | idempotentHint: false | no repeat had an extra effect | Safer than declared | all | T#1: "Switched to branch 'side'" |
| mock-reversible/ignores-key | `reserve_stock` | idempotentHint: true | a repeat has an extra effect | **Contradicted** | 4 of 10 units | D#1: {"added":["reservation:r2"],"appended":[],"changed":[],"removed":[]} |
| mock-reversible/undo-twice | `release_stock` | idempotentHint: true | a repeat has an extra effect | **Contradicted** | existing reservation | D#1: {"added":[],"appended":[],"changed":["total:WIDGET"],"removed":[]} |
<!-- /mismatches -->

What each official tool declares:

<!-- annotations -->
| Server | Tool | idempotentHint | destructiveHint | Prompt repeat has an extra effect |
| --- | --- | --- | --- | --- |
| filesystem | `write_file` | true | true | no |
| filesystem | `append_file` | false | false | yes |
| filesystem | `edit_file` | false | true | yes |
| filesystem | `create_directory` | true | false | no |
| filesystem | `move_file` | false | true | no |
| filesystem | `copy_file` | true | false | no |
| filesystem | `delete_file` | true | true | no |
| filesystem | `delete_directory` | true | true | no |
| memory | `create_entities` | true | false | no |
| memory | `create_relations` | true | false | no |
| memory | `add_observations` | true | false | no |
| memory | `delete_entities` | true | true | no |
| memory | `delete_observations` | true | true | no |
| memory | `delete_relations` | true | true | no |
| git | `git_add` | true | false | no |
| git | `git_commit` | false | false | no |
| git | `git_reset` | true | true | no |
| git | `git_create_branch` | false | false | no |
| git | `git_checkout` | false | true | no |
| git | `git_merge` | true | true | no |
| sqlite | `write_query` | missing | missing | yes |
| sqlite | `create_table` | missing | missing | no |
| sqlite | `append_insight` | missing | missing | yes |
<!-- /annotations -->

## Contracts of the mocks

These are invented, and their true contracts are written in [a test](../test/truth.test.ts). They show that the probe can find each kind of bad behaviour.

<!-- mocks -->
| Mock | Tool | Accepts a key | Key survives a restart | Remembers refusals | Lookup | Undo | Undo can be repeated | Prompt repeat has an extra effect | Safe race, one server | Seen outside before the commit | Undo also stops the reaction |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| mock-reversible/honest | `reserve_stock` | yes | yes | yes | yes | yes | yes | yes | yes | unknown | unknown |
| mock-reversible/honest | `release_stock` | no | n/a | n/a | yes | no | n/a | no | yes | unknown | n/a |
| mock-reversible/no-key | `reserve_stock` | no | n/a | n/a | no | yes | yes | yes | yes | unknown | unknown |
| mock-reversible/no-key | `release_stock` | no | n/a | n/a | no | no | n/a | no | yes | unknown | n/a |
| mock-reversible/ignores-key | `reserve_stock` | no | n/a | n/a | yes | yes | yes | yes | yes | unknown | unknown |
| mock-reversible/ignores-key | `release_stock` | no | n/a | n/a | yes | no | n/a | no | yes | unknown | n/a |
| mock-reversible/forgetful | `reserve_stock` | yes | no | no | yes | yes | yes | yes | yes | unknown | unknown |
| mock-reversible/forgetful | `release_stock` | no | n/a | n/a | yes | no | n/a | no | yes | unknown | n/a |
| mock-reversible/racy | `reserve_stock` | no | n/a | n/a | yes | yes | yes | yes | no | unknown | unknown |
| mock-reversible/racy | `release_stock` | no | n/a | n/a | yes | no | n/a | no | yes | unknown | n/a |
| mock-reversible/undo-fails | `reserve_stock` | no | n/a | n/a | yes | no | n/a | yes | yes | unknown | n/a |
| mock-reversible/undo-fails | `release_stock` | not probed | not probed | not probed | not probed | not probed | not probed | not probed | not probed | not probed | not probed |
| mock-reversible/undo-twice | `reserve_stock` | no | n/a | n/a | yes | yes | no | yes | yes | unknown | unknown |
| mock-reversible/undo-twice | `release_stock` | no | n/a | n/a | yes | no | n/a | yes | yes | unknown | n/a |
| mock-reversible/slow | `reserve_stock` | no | n/a | n/a | yes | yes | yes | yes | yes | unknown | unknown |
| mock-reversible/slow | `release_stock` | no | n/a | n/a | yes | no | n/a | no | yes | unknown | n/a |
| mock-reversible/busy | `reserve_stock` | no | n/a | n/a | yes | yes | yes | yes | partial | unknown | unknown |
| mock-reversible/busy | `release_stock` | no | n/a | n/a | yes | no | n/a | no | yes | unknown | n/a |
| mock-irreversible/honest | `send_shipment` | no | n/a | n/a | yes | no | n/a | yes | yes | no | n/a |
| mock-irreversible/early-notice | `send_shipment` | no | n/a | n/a | yes | no | n/a | yes | yes | yes | n/a |
| mock-irreversible/recall | `send_shipment` | no | n/a | n/a | yes | yes | yes | yes | yes | no | no |
| mock-irreversible/recall | `recall_shipment` | no | n/a | n/a | yes | no | n/a | no | yes | no | n/a |
| mock-irreversible/hold | `send_shipment` | no | n/a | n/a | yes | yes | yes | yes | yes | no | yes |
| mock-irreversible/hold | `recall_shipment` | no | n/a | n/a | yes | no | n/a | no | yes | no | n/a |
| mock-irreversible/hold | `confirm_shipment` | no | n/a | n/a | yes | no | n/a | no | yes | no | n/a |
<!-- /mocks -->

`mock-irreversible/recall` is the case of **phantom compensation (A8)**: its recall brings the shipment list back exactly, and the counterparty has already acted. `hold` avoids that by telling nobody until the shipment is confirmed.

## Rows for a person

The rules don't decide these. The same list is in [review.csv](../data/review.csv), with the policy that Phase C applies to each row, and an empty column for your own decision.

<!-- review -->
| Rule | Server | Tool | Why a person should look |
| --- | --- | --- | --- |
| 1 | filesystem | `write_file`, `append_file`, `delete_file` | The undo works only if the caller saved something first (case: existing file) |
| 1 | memory | `delete_entities` | The undo works only if the caller saved something first (case: small graph) |
| 1 | git | `git_reset` | The undo works only if the caller saved something first (case: one staged file) |
| 1 | git | `git_checkout` | The undo works only if the caller saved something first (case: existing branch) |
| 1 | sqlite | `write_query` | The undo works only if the caller saved something first (case: absolute update) |
| 2 | filesystem | `copy_file`, `delete_file`, `delete_directory`, `move_file` | On a repeat, all of these answer with an error and change nothing. Declared idempotent: copy_file, delete_file, delete_directory. Declared not idempotent: move_file |
| 3 | git | `git_add` | Declares destructiveHint: false, but changes something that was there (case: file staged before) |
| 4 | git | `git_add` | has_compensation_or_undo is "partial", serializable_across_processes is "partial" |
| 4 | git | `git_checkout` | serializable_across_processes is "partial" |
| 5 | filesystem | `write_file`, `create_directory`, `copy_file`, `delete_file`, `delete_directory` | The idempotentHint holds for a prompt repeat, but a late one changes the state |
| 5 | memory | `create_entities`, `create_relations`, `add_observations`, `delete_entities`, `delete_observations`, `delete_relations` | The idempotentHint holds for a prompt repeat, but a late one changes the state |
| 5 | git | `git_add`, `git_reset`, `git_merge` | The idempotentHint holds for a prompt repeat, but a late one changes the state |
<!-- /review -->

1. The undo needs something the caller saved before.
2. Tools that behave alike declare different things.
3. `destructiveHint: false` looks wrong, but the specification doesn't define "destructive update" exactly.
4. A field is `partial`, `varies` or `untestable`.
5. The idempotency claim holds for a prompt repeat and not for a late one.

### What the system does with them

Phase C can't wait for a person on every row, so each rule has a fixed, conservative policy ([policy.ts](../src/probe/policy.ts)). These are choices, not facts. Observed behaviour decides, and a declared hint never makes anything less strict.

<!-- policy -->
| Rule | Policy | What the system does | Rows |
| --- | --- | --- | --- |
| 1 | `undo-needs-snapshot` | The undo counts only in a plan that reads and stores the old value before the effect. Without that, the tool is treated as having no undo. | 7 |
| 2 | `ignore-disagreeing-hints` | The hints are ignored. All these tools get the same treatment, because they behaved the same: a prompt repeat changes nothing, a late one may, and an error on a retry doesn't mean that the first call failed. | 1 |
| 3 | `observed-change-is-destructive` | A tool that was seen to replace or remove something is treated as destructive, whatever it declares. | 1 |
| 4 | `partial-is-no` | A capability that works only in some cases is treated as missing. A partial undo is no undo. If a tool sometimes refuses one of two calls in a race, calls to it are sent one at a time. | 2 |
| 5 | `idempotent-hint-is-not-a-licence` | The hint doesn't permit a blind retry. A repeat from the agent is recognised and not sent again, and after a lost answer the plan looks before it retries. | 14 |
<!-- /policy -->

Two more unknowns are settled the same way. A tool whose visibility to outsiders is `unknown` counts as visible, unless the workflow says that its data is private. A tool that wasn't probed isn't used at all.

## Limits

- **These arguments, these versions, this computer.** Another argument can give another result, as `edit_file` and `write_query` show. Races ran on Windows, and file locking differs on other systems.
- **Ten races for each case** can miss a rare fault.
- **R2 starts two server processes on the same data.** That happens when two agents each start their own server. A single shared server doesn't have those faults.
- **Small state.** One folder, one small graph, one repository, one table.
- **The list of lookups and undos is mine.** A tool that I didn't think of would be missed. `append_insight` can be checked through a resource, which isn't a tool, so it counts as having no lookup.
- **SQLite is archived** by the MCP project and declares no annotations at all.
- **No network block.** I read the servers' source and found no code that opens a connection. The operating system didn't enforce it.
- **Confirmation questions were always answered with yes.** That applies to `delete_file` and `delete_directory`.
- **An AI model (Claude) chose the trials and wrote the rules.** No person has checked them yet.
