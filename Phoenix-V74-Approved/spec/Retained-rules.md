# Governing decisions and regression history

Use these as the reference rules carried from the approved V7.2 build. The original findings in the archived manual/Historic-rules.csv predate resolution. Twelve decisions were approved together. BR-11, BR-14 and BR-15 were previously resolved. These numbers are historical identifiers and are independent of the twelve approved MD decisions.

| Rule | Applies to | Rule to retain | Required counterexample |
|---|---|---|---|
| BR-01 | M01 M06 M07 | A worker obtains a handover or recorded supervisor override before making a new commitment on a claimed case. | Request service as a second worker before release. Refuse without altering promises. |
| BR-02 | M09 | Preserve actual arrival and entry separately. Hold implausible dates for evidence and another qualified manager. | Reject a pre-order date and check the rejected evidence remains after a correction. |
| BR-03 | M09 M15 | An unavailable purchase source blocks new payouts and retries. Reconciliation of earlier attempts remains possible. | Disable access after a pending attempt. Keep its reference and block a new one. |
| BR-04 | M07 M09 | Require ordinary receipt and inspection. Distinguish inspected items, earlier entitlement evidence and voluntary early exceptions. | Try payment before receipt, then use each authorised release route with the correct evidence. |
| BR-05 | M09 | Resolve payment conflicts across tickets. Block double recovery and deduct prior bank credit. | A dispute on a sibling ticket must hold a further refund for the same payment. |
| BR-06 | M07 M09 | The monetary requester and approver must be distinct people for approvals, changes and early exceptions. | Attempt to authorise after changing the same person's role. Refuse even for Super Admin. |
| BR-07 | M09 M15 | Use trusted payment and remaining line limits. Require independent evidence if the source cannot establish the balance. | A large manual cap without proof cannot unlock a payout. |
| BR-08 | M09 | Preserve first submission and provider deadline separately from later updates, revisions and duplicate events. | Replay evidence receipt. Original time stays fixed. A genuine revision has separate evidence. |
| BR-09 | M10 M15 | Recheck history coverage for product reviews when queuing and sending. Keep verified link while on hold. | Restrict coverage to 60 days against a 120-day-old order. No product invitation until reverified. |
| BR-10 | M10 | Suppress immediately on opt-out and retain a distinct stop-check until the provider outcome is evidenced. | Reconcile an unknown result after opt-out and check the case can close with the stop-check still tracked. |
| BR-12 | M02 M19 | A paused market requires different lead and backup. Keep replies linked and new contacts monitored. | Repeat a message, test the weekend and test an urgent referral. No silent loss. |
| BR-13 | M01 M06 | Resolution and closure on claimed work require the active worker or explicit successor. | Hand over an unread case and verify that closure still requires contact review. |
| BR-11 | M23 | Retain expired requests as history and require a new reset request. | Try to reuse an expired ID. |
| BR-14 | M02 M06 M24 | Unsaved notes stay private to the operating identity. Test separate real sessions before release. | Switch profiles mid-draft. The next agent cannot read it. |
| BR-15 | M08 | Rank exact task IDs first while keeping partial discovery. | TASK-1 must precede TASK-10 and TASK-11. |

## Historical defect ledger

Preserve every original observation, expected result and test reference in the accompanying registers. Re-evaluate open risks with current data and permissions. An old pass is evidence of a prior exercise.

- V7.2 • 34 issues in baseline/manual/Fixes-V72.csv.
- V7.3 • 35 issues in baseline/manual/Fixes-V73.csv.
- V7.4 • 23 corrections in baseline/handover/V74-23-Corrections.csv. These comprise three critical, twelve high and eight medium items.
- Revision 17 • logo and ownership only. Historical only.
- Revision 18 • all twelve approved MD controls in the demo. Use app/dist for current source.
- Use the current spec/Approved-decisions.md and acceptance/Decision-tests.csv. Earlier pending statuses refer to the pre-approval snapshot.

During development identify each issue by its release and ID. Preserve its original failure as a regression input, the fixed expected output and corresponding negative control. Record a fresh automated test reference, browser proof, staff verdict where needed and the build ID. Reopen the affected requirement on any discrepancy.
