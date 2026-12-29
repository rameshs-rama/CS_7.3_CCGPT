# Phoenix V7.4 local build: progress

Reference: V7.4 revision 18 (`307d0c5d423a`). Release status: **NO-GO for production**. Staff sign-off is blank and belongs to named staff.

Stack: React 19 · FastAPI · PostgreSQL 16 · Redis · Nginx (two API processes behind one address, plus a worker).

## Module status and gaps found in the read-only review

Every module works in the reference as a single-tab simulation. "Gap" is what the reference lacks for a persistent, multi-person desk. Built in this order, because each group depends on the one before it.

| Order | Module | Status | Gap to close | Approved controls | Access | Reference code |
|---|---|---|---|---|---|---|
| 1 | M24 Profile & Security | Built; independent check done, 20 findings fixed and retested by the builder | No real identity: a role menu switches the account | MD-01, MD-11, MD-12 | all demo profiles | `portal.js`, `admin.js`, `access-v7.js` |
| 2 | M22 User Management | Built; independent check done, 20 findings fixed and retested by the builder | Account changes keep limited history; sessions do not exist | MD-01, MD-11, MD-12 | users, roles, accounts as applicable | `admin.js`, `access-v7.js`, `workflow-access.js`, `portal.js` |
| 3 | M23 User Profile Requests | Built; independent check done, 20 findings fixed and retested by the builder | Verification only; no link, expiry or password store | MD-12 | accounts | `admin.js`, `portal.js` |
| 4 | M19 Master data | Built and tested; independent check pending | Changes live in one browser tab; no version check | Baseline | read for reference and masters for changes | `data.js`, `v7-bootstrap.js`, `portal.js`, `admin.js`, `catalog.js`, `market-routing.js` |
| 5 | M20 Category Management | Built and tested; independent check pending | Deletion can race with new use | Baseline | masters | `catalog.js`, `admin.js`, `portal.js`, `category-analytics.js` |
| 6 | M21 Product Management | Built and tested; independent check pending | SKU uniqueness is checked only on screen | Baseline | masters | `portal.js`, `catalog.js`, `operations.js`, `admin.js` |
| 7 | M04 Customers | Built and tested; independent check pending | Protected corrections need independent review at commit (MD-12) | MD-02, MD-04, MD-10, MD-11, MD-12 | read, work, correction, importPreview, importPublish, merge | `catalog.js`, `cs-records.js`, `shopify-v7.js`, `portal.js` |
| 8 | M05 New Query | Not started | No durable drafts; duplicate submissions possible | MD-02, MD-03, MD-04, MD-06 | read, work | `portal.js`, `manual-intake.js`, `question-editor.js`, `questions.js`, `question-suggestions.js` |
| 9 | M06 All Tickets | Not started | Claims and hand-overs are not safe between people | MD-02, MD-03, MD-04, MD-05, MD-06, MD-07, MD-10, MD-11, MD-12 | read, work, assign | `portal.js`, `workflow-access.js`, `work-handover.js`, `question-workspace.js`, `replacements.js` |
| 10 | M08 Follow-ups | Not started | Deadlines are checked only while a tab is open | MD-03, MD-04, MD-05, MD-06, MD-07 | read plus the task-specific grant | `operations.js`, `workflow-access.js`, `portal.js` |
| 11 | M01 My work | Not started | Counts recomputed per tab | MD-03, MD-05, MD-06, MD-07 | read | `data.js`, `v7-bootstrap.js`, `portal.js`, `operations.js`, `work-handover.js` |
| 12 | M02 Email inbox | Not started | Simulated mailbox in memory; no delivery outbox | MD-04, MD-06, MD-07 | read, work, emailSend | `email-v7.js`, `email-outcomes.js`, `email-resolution.js`, `reply-attribution.js`, `v7-ui.js`, `market-routing.js` |
| 13 | M03 Calls | Not started | Simulated calls; no event de-duplication across processes | MD-05, MD-06 | read, work, configured caller | `cloudtalk-v7.js`, `cloudtalk-ui-v7.js`, `operations.js` |
| 14 | M07 Ticket Requests | Only the Protected corrections tab (with M04) | Decisions are not rechecked atomically (MD-01, MD-06) | MD-01, MD-02, MD-12 | work to request | `portal.js`, `operations.js`, `replacements.js`, `cancellations.js`, `rma-waivers.js`, `service-identity.js` |
| 15 | M09 Logistics | Not started | Receipts, dispatch and money lack transactions (MD-02, MD-07) | MD-01, MD-02, MD-07, MD-11, MD-12 | logistics, finance, dispute, work and appropriate approval authority | `portal.js`, `finance.js`, `operations.js`, `rma-waivers.js`, `replacements.js`, `cancellations.js`, `service-identity.js`, `finance-ledger.js`, `disputes.js` |
| 16 | M15 Connections | Not started | Connections are browser-local; no secret storage | MD-12 | integrationsManage | `v7-ui.js`, `onboarding-v7.js`, `onboarding-ui-v7.js`, `v7-config.js`, `shopify-v7.js`, `cloudtalk-v7.js` |
| 17 | M11 Knowledge Base | Not started | Publishing can race; no server version | MD-06 | kbRead, kbEdit, kbPublish | `knowledge-v7.js`, `ai-ui-v7.js`, `ai-assist-v7.js`, `catalog.js` |
| 18 | M16 Automation settings | Not started | Deterministic fixtures only; must never send or approve | MD-06 | automationManage | `ai-assist-v7.js`, `ai-ui-v7.js`, `onboarding-v7.js` |
| 19 | M10 Review requests | Not started | Suppression and consent are per tab | MD-07 | read, reviewSend | `reviews-v7.js`, `v7-ui.js`, `shopify-v7.js` |
| 20 | M12 Insights | Not started | Reports read one tab’s state (MD-08, MD-09) | MD-03, MD-04, MD-06, MD-09, MD-10, MD-11 | read, insights with separate export permission | `category-analytics.js`, `category-analytics-ui.js`, `question-analytics.js`, `question-insights.js`, `portal.js` |
| 21 | M13 AI insights | Not started | Metrics read one tab’s state (MD-10) | MD-08, MD-09, MD-11 | read, aiInsights and applicable export rights | `ai-assist-v7.js`, `ai-ui-v7.js`, `reply-attribution.js` |
| 22 | M14 Exports | Not started | File links stay in browser memory; retrieval needs a server check (MD-11) | MD-03, MD-08, MD-09, MD-10, MD-11 | read, export and dataset grants | `portal.js`, `cs-records.js`, `export-access-v7.js`, `question-analytics.js` |
| 23 | M17 Developer tools | Not started | Diagnostics must stay aggregate-only | MD-11 | developerTools | `access-v7.js`, `ai-ui-v7.js`, `portal.js` |
| 24 | M18 Version 7.4 plan | Not started | Static plan text | Baseline | all demo profiles | `v7-ui.js`, `portal.js` |

## Results so far (29 December 2026, fresh runs on this build)

| Check | Result |
|---|---|
| Reference package, `verify.mjs --tests` | 375 files match, 708 of 708 tests pass |
| Backend suite (`work/backend/tests`) | 151 passed, 0 failed |
| Browser: administration | 15 passed, 0 failed |
| Browser: session, focus and invitations | 6 passed, 0 failed |
| Browser: master data, categories, products | 11 passed, 0 failed |
| Browser: customers and corrections | 12 passed, 0 failed |

Browser evidence is in `work/evidence/browser/`. These runs are evidence for review. They are not staff acceptance.

## Independent check of the foundation, M22, M23 and M24

A separate agent compared 880 random account and role changes with the reference and found no difference. It found no way to gain extra access, no lost or duplicated write and no password-link leak. It confirmed 20 defects. Each is fixed; server-side ones have a check in `backend/tests/test_gate_findings.py`, and screen ones in `browser/session.cjs`. The agent has not rechecked the fixes.

| No. | Defect | Now |
|---|---|---|
| 1 | Refusals could go unrecorded when many arrived at once | Every refusal is recorded |
| 2 | A signed-out request could cancel a person’s genuine reset | It never replaces a waiting request and is labelled for the reviewer |
| 3 | Editing an invited account silently broke its link | A new link is issued, logged and announced; a New invitation button was added |
| 4 | An open tab never timed out | Automatic refresh no longer counts as use |
| 5 | Saving without a change signed people out | Only a real change ends sessions |
| 6 | An open form covered the sign-in page | Sign-in covers the desk; the same person keeps the entries, anyone else starts clean |
| 7 | Parallel guesses passed the password limit | All guesses share one limit |
| 8 | Search text and personal data reached the API logs | Removed from the logs |
| 9 | A change could omit the version it started from | The version is required |
| 10 | Unreadable characters gave a bare error | Explained refusal |
| 11 | Some forgotten-password requests were dropped silently | The person is told |
| 12 | A reset review needed no recent password | It does now |
| 13, 14 | Hidden characters allowed duplicate role names and odd emails | Refused |
| 15 | Keyboard focus was lost after refusals and in the narrow menu | Focus is kept |
| 16 | Response time hinted whether an account exists | A known and an unknown email take equally long |
| 17 | A failed link delivery could look saved | Nothing is saved if the link cannot be written |
| 18 | People without permission were asked for a password | Refused and recorded first |
| 19 | The database owner could empty the history tables | Blocked by trigger |
| 20 | An interrupted background job could finish twice | Only the current holder can finish it |

Two accounts of the same person also can no longer review each other’s reset (MD-01).

## Differences from the reference to review

- Real sign-in replaces the role menu. The role menu exists only in the separate demo mode.
- User, role, download-market and reset decisions ask for the password again after 15 minutes. An access change ends that person’s open sessions.
- Renaming a Country Manager keeps their extra download markets. The reference cleared them when the stored role order differed.
- Invitation and reset links are written to `work/var/mail/` on this computer. No email is sent.
- The refund identity reference is visible only to its requester, correction reviewers and Finance.

## Known limits

- The history import is the synthetic demonstration batch. Reading real files is not built.
- Record search scans in memory. It suits the demo volume and has not been measured at scale.
- Not tested yet: Redis or database outage on the full screens, backup and restore, a real screen reader, colour contrast.
- Docker files are not written. Docker is not available here to test them.
