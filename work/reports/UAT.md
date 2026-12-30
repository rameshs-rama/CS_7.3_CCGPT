# Test report: Phoenix V7.4 local build

These are the builder's own test results on synthetic records. They are not staff acceptance. Staff sign-off is at the end and is blank.

## Build and environment

| | |
|---|---|
| Build tested | V7.4 revision 18, reference `307d0c5d423a`. Branch `claude/upbeat-bohr-3k1geq`; the commit that adds this file |
| Date | 30 December 2026 |
| Computer | Ubuntu 24.04 in an isolated container, 4 processors, 16 GB |
| Software | Python 3.12, FastAPI 0.170.1, PostgreSQL 16, Redis 7, Nginx, Node 22.24, React 19, Chromium with Playwright |
| Addresses | `127.0.0.1:8480` signed-in desk, `:8481` demo role menu, `:8482` tests with a clock control |
| Clock | Comparisons with the approved code use its own fixed moment, 24 December 2026. Browser runs use the real date, and the sample records follow it |
| Connections | None. Provider results are simulated. Browser tests stop any request that leaves this computer |

## Results on this build

| Check | Result | Evidence |
|---|---|---|
| Server, database, simultaneous changes, comparison with the approved code | **2058 passed, 0 failed** | `evidence/backend/junit.xml` |
| 60 decision checks | **60 passed** | `reports/TRACEABILITY.csv` |
| 147 scenarios | **147 passed** | same |
| 120 requirement sections | **120 pass, drawn from their cases and module suites** | same |
| 210 approval combinations | **210 passed** | `backend/tests/test_approval_matrix.py` |
| 384 menu outcomes (8 roles and 8 people, 24 screens) | **384 as expected**: 240 open, 12 refused, 132 hidden. Every hidden screen was also opened by its address | `evidence/browser/roles/menu.csv` |
| 27 permissions, each given alone to a real account | **27 as expected** | `evidence/browser/roles/permissions.csv` |
| The three rules the owner changed (part of the server and browser totals) | **57 server tests and 9 browser checks passed** | `backend/tests/test_owner_rules.py`, `evidence/browser/owner-rules/` |
| Browser, 24 suites | **364 passed, 0 failed** | `evidence/browser/*/results.json` with pictures |
| Approved package's own browser script, unchanged, on this build's demo mode | **Passed: 24 screens, 29 files, withdrawn link refused** | `evidence/acceptance/` |
| Approved package's file checker on those downloads | **29 files passed** | `evidence/acceptance/` |
| UK and France files | **Passed** | `evidence/acceptance/` |
| Recovery drill | **10 passed, 0 failed** | `evidence/recovery/results.json` |

A scenario or decision check counts as passed only if a test named after it ran on this build and passed. The last column of `TRACEABILITY.csv` is for staff and is empty.

## Results on the approved package

Kept apart from the results above. They show that the reference is intact. They say nothing about this build.

| Check | Result | Evidence |
|---|---|---|
| `node --test` in `work/app` | 708 of 708 passed | `evidence/reference/node-test.tap` |
| `qa/all.py` in a disposable copy | 45 batches, 0 failures. 62 CSV files compared, 147 simulated cases | `evidence/reference/qa-all.txt` |
| Files against the supplied checksums | 375 match | `evidence/reference/baseline-verify.txt` |

The 45 batches run inside the approved demo and cannot run on this build. The same rules are covered here by the comparison tests (`test_*_parity.py`), which send the same actions to the approved code and to this server and compare the outcome. Since 30 December 2026 the build differs on purpose in three rules that the owner changed (`RELEASE.md`).

## Roles

| Person | Seen on this build |
|---|---|
| Super Admin | Every screen. Only this role gets the full review file |
| Head of CS | All markets. Decides requests, but not their own replacement without a return or their own waiver of a whole return |
| Country Manager (UK) | UK decisions only. US and French records: refused by the server, also by direct address and in files |
| CS Executive | Works tickets and asks for approval. Reads "Awaiting decision" and cannot decide |
| Logistics | Receipts and dispatch. No approval, no money |
| Finance | Refunds and disputes. Files hold no customer details |
| Developer | Developer tools and Profile only. No customer record |
| Data Steward | Master data and record corrections, as in the supplied role |

What a person may do is read from their account for every request. Removing a role ends their sessions and stops their files.

## The five demonstrations

| Demonstration | Expected | Observed | Test |
|---|---|---|---|
| One contact, four questions, three answered at once | One ticket, one open task, cannot be closed early | As expected | D01; `new-query` and `tickets` suites |
| Part of a return arrives, the rest is waived | Dispatch allowed only after the manager's approval; receipts unchanged | As expected | Service S04, S22, S23 |
| The same remedy asked for on two tickets | The second is refused, also when both arrive at the same moment | As expected | MD-02-T01 to T05 |
| Safety complaint and bank dispute, settled in either order | Two separate reviews; the second still holds the case | As expected | MD-07-T02, C38 |
| Download markets change while a link exists | The link stops at once and does not come back | As expected | MD-11-T04; `exports` suite |

## Calculations

- 7, 30 and 60 day rankings, custom periods, shares, medians, delays and missed follow-ups were counted again from the stored rows by separate code: 7 filters by 6 periods. No difference (`test_accept_reports.py`).
- A separate agent compared about 14,000 figures by its own calculation. No difference.
- A percentage of nothing is shown as no value, never as 0% or an error.
- Refund balances under two attempts at the same moment: one succeeds, and the balance never goes below zero.

## Files downloaded in the browser

29 files were saved by the browser and compared with the full data file of the same session. The approved package's record of the same check is in its `evidence/final-browser`.

| File | Rows | Columns | Fields compared | Result |
|---|---|---|---|---|
| `support-v7-complete-demo-data.json` | 337 | – | – | Pass |
| `repeat.json` | 337 | – | – | Pass |
| `AI-activity.csv` | 1 | 17 | 13 | Pass |
| `call-logs.csv` | 1 | 27 | 24 | Pass |
| `cohort.csv` | 32 | 94 | 2944 | Pass |
| `exact.csv` | 2 | 69 | 134 | Pass |
| `filtered.csv` | 2 | 93 | 184 | Pass |
| `linked.csv` | 3 | 69 | 201 | Pass |
| `manager-extended.csv` | 1 | 24 | – | Pass |
| `manager-uk.csv` | 49 | 24 | – | Pass |
| `missed.csv` | 1 | 30 | 29 | Pass |
| `rank-complaints.csv` | 3 | 19 | – | Pass |
| `rank-enquiries.csv` | 9 | 19 | – | Pass |
| `selection.csv` | 4 | 70 | 268 | Pass |
| `support-activities.csv` | 42 | 9 | 378 | Pass |
| `support-calls.csv` | 1 | 27 | 24 | Pass |
| `support-communications.csv` | 9 | 71 | 639 | Pass |
| `support-customers.csv` | 10 | 8 | 80 | Pass |
| `support-disputes.csv` | 1 | 14 | 14 | Pass |
| `support-follow-ups.csv` | 43 | 29 | 1247 | Pass |
| `support-questions.csv` | 5 | 69 | 335 | Pass |
| `support-refunds.csv` | 1 | 26 | 26 | Pass |
| `support-return-waivers.csv` | 1 | 26 | 26 | Pass |
| `support-returns.csv` | 3 | 22 | 63 | Pass |
| `support-service-requests.csv` | 6 | 27 | 162 | Pass |
| `support-tickets.csv` | 71 | 92 | 6532 | Pass |
| `tasks.csv` | 37 | 30 | 1073 | Pass |
| `voc-questions.csv` | 5 | 70 | 335 | Pass |
| `voc-summary.csv` | 11 | 17 | – | Pass |

In total 14,731 fields, against 14,737 in the approved record. The difference is one column that this build never fills (`previousId`, 6 rows of service requests). Two manager files have one or two more approved columns than the record (`customer_resolution_minutes`, `question_count`). A dash means the checker compares those files by other rules, such as the market of every row.

The full JSON file held 33 datasets with 337 rows. All 260 references across its 21 declared relationships led to a record.

The UK and France AI activity files (`evidence/acceptance/markets`) each held only their own store's rows.

Also checked: every filtered row is in the file, not only the page shown; accents survive; text that looks like a formula stays text; restricted files leave out personal and payment details; a forwarded, expired or withdrawn link is refused.

## Restart, loss and restore

| Event | Seen |
|---|---|
| Work, the signed-in session and a retried press survive a restart of every process | CUS-1001 |
| One of the two API processes is killed: requests go to the other | 30 of 30 requests answered, a new record saved |
| The worker is killed: queued work is done by the next one, once | worker running again |
| Redis is lost: people keep working, and it is used again when it returns | CUS-1003 saved while the cache was 'degraded' |
| PostgreSQL is lost: a plain message, nothing half saved, normal again when it returns | 503 “The desk cannot reach its database. Your work was not saved. Try again shortly.” The same press then saved it once |
| A backup is made, and checked by restoring it into a separate database | phoenix_test-20261230T132654Z.dump, 211 KB, 54 tables, 389 rows |
| A damaged backup is refused and the running records are untouched | The backup does not match its checksum. Nothing was changed. |
| Restore brings back the records as they were, and ends every earlier session and file | Phoenix test restored from work/var/backup/phoenix_test-20261230T132654Z.dump. The records it replaced are kept as phoenix_test_before_20261230132655. Undo with: stack.sh rollback test |
| Rollback returns to the records that the restore replaced | Phoenix test is back on phoenix_test_before_20261230132655. The records it replaced are kept as phoenix_test_before_20261230132659. |
| A large download arrives whole through Nginx | 21.0 MB, 9067 rows, each ticket once |

Before the rule changes, a new clone was started from nothing with the README's commands: ready in 27 seconds, and sign-in, backup, check, restore, rollback and migrate worked.

## Defects

Independent agents checked every module before the next one was built. `PROGRESS.md` lists each confirmed defect, its level and its fix. The low ones from the rule changes that are left on purpose are listed there. No other confirmed defect is open. Differences kept because the approved demo behaves the same way are listed there and, where they need a decision, in `RELEASE.md`.

Found in the final round:

| Defect | Level | Now |
|---|---|---|
| An order number of spaces only was ignored without a word (S15) | Low | Refused with a message; retested |
| The approved title "Permission needed" was missing from refusal pages (A02, QA18) | Low | Restored; retested |
| After a server process was killed, `stack.sh start` could take it for a running one and not replace it | Medium | Corrected; the drill passed three times in a row |
| Starting the tests while the database was stopped failed, because several workers started it at once | Tests only | They take turns; retested |

## Not done

- **Staff acceptance.** Nobody from the team has used this build.
- **Real providers.** Gmail, Shopify, CloudTalk, Judge.me, payments and AI are simulated.
- **Other browsers and devices.** Only Chromium, with phone sizes of 390 and 320 pixels imitated. No Safari, Firefox, Edge or real phone.
- **Screen readers.** Names, focus and keyboard use were tested. No real screen reader was used.
- **French wording.** Accents and French records were tested. No French speaker reviewed the texts.
- **Many people at once.** Simultaneous changes were tested for correctness, not speed under load.
- **Security test by an outside party, off-site backups, a second computer.** See `RELEASE.md`.
- **Containers.** They were built and run once. The build used local base images that trust this test network's certificate, so the published base images themselves were not used.

## Staff sign-off

To be completed only by the named person.

| Area | Name | Date | Decision |
|---|---|---|---|
| CS Executive | | | |
| Country Manager | | | |
| Head of CS | | | |
| Logistics | | | |
| Finance | | | |
| Safety | | | |
| Access control | | | |
| Owner | | | |
