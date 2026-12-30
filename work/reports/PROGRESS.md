# Phoenix V7.4 local build: progress

Reference: V7.4 revision 18 (`307d0c5d423a`). Release status: **NO-GO for production**. Staff sign-off is blank and belongs to named staff.

Stack: React 19 · FastAPI · PostgreSQL 16 · Redis · Nginx (two API processes behind one address, plus a worker).

## Where this stands

| | |
|---|---|
| Last completed step | All 24 modules built, checked and tested; the three rules the owner changed are in place, checked by an independent agent and tested |
| Changed files | Everything is in `work/`. `Phoenix-V74-Approved/` is unchanged. See the commits on `claude/upbeat-bohr-3k1geq` |
| Commands used | `scripts/browser.sh`; `pytest tests -n 3 --junitxml=../evidence/backend/junit.xml`; `acceptance/recovery.py`; `acceptance/run.cjs`; `qa/check_files.py`; `acceptance/traceability.py` |
| Outcome | See "Results on this build" and [`UAT.md`](UAT.md) |
| Blockers | None for developer review. Production needs everything listed in [`RELEASE.md`](RELEASE.md) |
| Next action | The owner confirms the details of the three changed rules ([`RELEASE.md`](RELEASE.md)); a developer reviews the code; named staff test |

## Module status and gaps found in the read-only review

Every module works in the reference as a single-tab simulation. "Gap" is what the reference lacks for a persistent, multi-person desk. Built in this order, because each group depends on the one before it.

| Order | Module | Status | Gap to close | Approved controls | Access | Reference code |
|---|---|---|---|---|---|---|
| 1 | M24 Profile & Security | Built; **passed** its independent check | No real identity: a role menu switches the account | MD-01, MD-11, MD-12 | all demo profiles | `portal.js`, `admin.js`, `access-v7.js` |
| 2 | M22 User Management | Built; **passed** its independent check | Account changes keep limited history; sessions do not exist | MD-01, MD-11, MD-12 | users, roles, accounts as applicable | `admin.js`, `access-v7.js`, `workflow-access.js`, `portal.js` |
| 3 | M23 User Profile Requests | Built; **passed** its independent check | Verification only; no link, expiry or password store | MD-12 | accounts | `admin.js`, `portal.js` |
| 4 | M19 Master data | Built; **passed** its independent check | Changes live in one browser tab; no version check | Baseline | read for reference and masters for changes | `data.js`, `v7-bootstrap.js`, `portal.js`, `admin.js`, `catalog.js`, `market-routing.js` |
| 5 | M20 Category Management | Built; **passed** its independent check | Deletion can race with new use | Baseline | masters | `catalog.js`, `admin.js`, `portal.js`, `category-analytics.js` |
| 6 | M21 Product Management | Built; **passed** its independent check | SKU uniqueness is checked only on screen | Baseline | masters | `portal.js`, `catalog.js`, `operations.js`, `admin.js` |
| 7 | M04 Customers | Built; **passed** its independent check | Protected corrections need independent review at commit (MD-12) | MD-02, MD-04, MD-10, MD-11, MD-12 | read, work, correction, importPreview, importPublish, merge | `catalog.js`, `cs-records.js`, `shopify-v7.js`, `portal.js` |
| 8 | M05 New Query | Built; **passed** its independent check | No durable drafts; duplicate submissions possible | MD-02, MD-03, MD-04, MD-06 | read, work | `portal.js`, `manual-intake.js`, `question-editor.js`, `questions.js`, `question-suggestions.js` |
| 9 | M06 All Tickets | Built; checked independently three times. The last five minor fixes are tested, not independently rechecked | Claims and hand-overs are not safe between people | MD-02, MD-03, MD-04, MD-05, MD-06, MD-07, MD-10, MD-11, MD-12 | read, work, assign | `portal.js`, `workflow-access.js`, `work-handover.js`, `question-workspace.js`, `replacements.js` |
| 10 | M08 Follow-ups | Built; **passed** its independent check | Deadlines are checked only while a tab is open | MD-03, MD-04, MD-05, MD-06, MD-07 | read plus the task-specific grant | `operations.js`, `workflow-access.js`, `portal.js` |
| 11 | M01 My work | Built; checked independently, one defect fixed and tested | Counts recomputed per tab | MD-03, MD-05, MD-06, MD-07 | read | `data.js`, `v7-bootstrap.js`, `portal.js`, `operations.js`, `work-handover.js` |
| 12 | M02 Email inbox | Built; checked independently, five defects fixed and tested, not independently rechecked | Simulated mailbox in memory; no delivery outbox | MD-04, MD-06, MD-07 | read, work, emailSend | `email-v7.js`, `email-outcomes.js`, `email-resolution.js`, `reply-attribution.js`, `v7-ui.js`, `market-routing.js` |
| 13 | M03 Calls | Built; checked independently by two agents, all confirmed defects fixed and tested, not independently rechecked | Simulated calls; no event de-duplication across processes | MD-05, MD-06 | read, work, configured caller | `cloudtalk-v7.js`, `cloudtalk-ui-v7.js`, `operations.js` |
| 14 | M07 Ticket Requests | Built; checked and rechecked independently. All confirmed defects fixed and tested. Its two open rules were changed by the owner on 30 December 2026 | Decisions are not rechecked atomically (MD-01, MD-06) | MD-01, MD-02, MD-12 | work to request | `portal.js`, `operations.js`, `replacements.js`, `cancellations.js`, `rma-waivers.js`, `service-identity.js` |
| 15 | M09 Logistics | Built; checked by two agents and the fixes by a third. All confirmed defects fixed and tested except one visibility question, which the owner decided to keep as it is; the last six fixes were tested but not independently rechecked. Its two open rules were changed by the owner on 30 December 2026 | Receipts, dispatch and money lack transactions (MD-02, MD-07) | MD-01, MD-02, MD-07, MD-11, MD-12 | logistics, finance, dispute, work and appropriate approval authority | `portal.js`, `finance.js`, `operations.js`, `rma-waivers.js`, `replacements.js`, `cancellations.js`, `service-identity.js`, `finance-ledger.js`, `disputes.js` |
| 16 | M15 Connections | Built; checked independently, four defects found: three fixed and tested, one is a deliberate difference. The fixes were not independently rechecked | Connections are browser-local; no secret storage | MD-12 | integrationsManage | `v7-ui.js`, `onboarding-v7.js`, `onboarding-ui-v7.js`, `v7-config.js`, `shopify-v7.js`, `cloudtalk-v7.js` |
| 17 | M11 Knowledge Base | Built; checked independently, all defects found fixed and tested. The fixes were not independently rechecked | Publishing can race; no server version | MD-06 | kbRead, kbEdit, kbPublish | `knowledge-v7.js`, `ai-ui-v7.js`, `ai-assist-v7.js`, `catalog.js` |
| 18 | M16 Automation settings | Built; checked independently together with M11, all defects found fixed and tested. The fixes were not independently rechecked | Deterministic fixtures only; must never send or approve | MD-06 | automationManage | `ai-assist-v7.js`, `ai-ui-v7.js`, `onboarding-v7.js` |
| 19 | M10 Review requests | Built; checked independently, all defects found fixed and tested. The fixes were not independently rechecked | Suppression and consent are per tab | MD-07 | read, reviewSend | `reviews-v7.js`, `v7-ui.js`, `shopify-v7.js` |
| 20 | M12 Insights | Built; checked independently (screens and server), confirmed defects fixed and tested. Fixes to M12 to M14 were rechecked with M17 | Reports read one tab’s state (MD-08, MD-09) | MD-03, MD-04, MD-06, MD-09, MD-10, MD-11 | read, insights with separate export permission | `category-analytics.js`, `category-analytics-ui.js`, `question-analytics.js`, `question-insights.js`, `portal.js` |
| 21 | M13 AI insights | Built; checked independently (screens and server), confirmed defects fixed and tested. Fixes to M12 to M14 were rechecked with M17 | Metrics read one tab’s state (MD-10) | MD-08, MD-09, MD-11 | read, aiInsights and applicable export rights | `ai-assist-v7.js`, `ai-ui-v7.js`, `reply-attribution.js` |
| 22 | M14 Exports | Built; checked independently (screens and server), confirmed defects fixed and tested. Fixes to M12 to M14 were rechecked with M17 | File links stay in browser memory; retrieval needs a server check (MD-11) | MD-03, MD-08, MD-09, MD-10, MD-11 | read, export and dataset grants | `portal.js`, `cs-records.js`, `export-access-v7.js`, `question-analytics.js` |
| 23 | M17 Developer tools | Built; checked independently, all confirmed defects fixed and tested. The fixes were not independently rechecked | Diagnostics must stay aggregate-only | MD-11 | developerTools | `access-v7.js`, `ai-ui-v7.js`, `portal.js` |
| 24 | M18 Version 7.4 plan | Built; checked independently, all confirmed defects fixed and tested. The fixes were not independently rechecked | Static plan text | Baseline | all demo profiles | `v7-ui.js`, `portal.js` |

## Results on this build (30 December 2026)

| Check, all run in `work/` | Result |
|---|---|
| Backend suite, all modules, from a stopped machine | 2058 passed, 0 failed, 856 s |
| Browser: admin | 15 passed, 0 failed |
| Browser: session | 19 passed, 0 failed |
| Browser: masters | 14 passed, 0 failed |
| Browser: customers | 14 passed, 0 failed |
| Browser: new-query | 20 passed, 0 failed |
| Browser: tickets | 28 passed, 0 failed |
| Browser: followups | 21 passed, 0 failed |
| Browser: slow | 12 passed, 0 failed |
| Browser: my-work | 7 passed, 0 failed |
| Browser: inbox | 19 passed, 0 failed |
| Browser: calls | 13 passed, 0 failed |
| Browser: requests | 21 passed, 0 failed |
| Browser: logistics | 21 passed, 0 failed |
| Browser: connections | 15 passed, 0 failed |
| Browser: knowledge | 16 passed, 0 failed |
| Browser: automation | 6 passed, 0 failed |
| Browser: reviews | 12 passed, 0 failed |
| Browser: insights | 20 passed, 0 failed |
| Browser: ai-insights | 9 passed, 0 failed |
| Browser: exports | 13 passed, 0 failed |
| Browser: developer | 14 passed, 0 failed |
| Browser: roles | 17 passed, 0 failed |
| Browser: onscreen | 9 passed, 0 failed |
| Browser: owner-rules | 9 passed, 0 failed |
| Browser, all together (24 suites) | 364 passed, 0 failed. In the full run two checks failed because of the checks themselves; see below |
| Recovery drill (`acceptance/recovery.py`) | 10 passed, 0 failed |
| Approved browser script on this build's demo mode | 24 screens, 29 files, passed |
| Approved file checker on those files | 29 files, 14,731 fields, passed |
| UK and France files | Passed |
| Clean start from a new clone (before the rule changes, not repeated) | Ready in 27 s; sign-in, backup, check, restore, rollback and migrate worked |

Two suites were corrected during the final run and then repeated: a check still looked for the old look of the refusal page, and the drill had two wrong expectations of its own. In both cases the build was right.

After the rule changes the recovery drill failed once: `stack.sh start` took a process that had just been killed for a running one and did not replace it. The script is corrected, and the drill then passed three times in a row.

In the last full browser run two checks failed now and then. Both were looked into before anything was changed, and in both the build was right:

- `tickets`: a person presses save and reloads at once. The check expected the words back in the box. About once in ten times the browser still sends the update in that instant, so the words are on the ticket instead. In 28 repeats they were in the box 25 times and saved once 3 times, never lost and never doubled. The check now asks for exactly that.
- `roles`: a Developer opens the customers address. The server refused every time and no customer data was shown in 68 repeats, but the check could read the page after its heading and before the refusal. It now waits for the server's answer on every page, and passed twice.

## Independent check of the foundation, M22, M23 and M24

A separate agent compared 880 random account and role changes with the reference and found no difference. It found no way to gain extra access, no lost or duplicated write and no password-link leak. It confirmed 20 defects. Each is fixed; server-side ones have a check in `backend/tests/test_gate_findings.py`, and screen ones in `browser/session.cjs`. On recheck 18 of the 20 fixes held. Numbers 6 and 17 needed more work, which is listed below.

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

## Second and third independent checks: M19, M20, M21, M04 and sign-in

All have now passed: M04 on the third check, and M19, M20, M21 and sign-in on the fifth. The table lists what was found and fixed on the way.

| Area | Defect | Now |
|---|---|---|
| Sign-in | A second tab could sign in as someone else while the first still showed the last person's form, typed password, searches or refund reference | The first tab clears everything before it shows the new person |
| Sign-in | A late reply from the last person's session could sign out, prompt or close a form for the next person | Late replies are dropped |
| Sign-in | With Redis down, each API process counted password attempts separately, so ten guesses were possible instead of five | Attempts are always counted in PostgreSQL, so a Redis fault cannot reset or split the count |
| Sign-in | Several correct sign-ins at one moment could refuse each other | They all get in |
| Password resets | A reset link that could not be stored was reported as an ordinary review | The reviewer is told, also when the request is repeated |
| Master data | A category could be deleted with a child nobody had been shown | Refused until the current list is reviewed |
| Master data | After an out-of-date refusal, the dialog could never succeed | It closes and the list reloads |
| Master data | Blank-looking characters allowed blank names and lookalike product codes | Refused; Hindi and Persian joiners still work |
| Master data | The history did not keep old and new names | Both are kept |
| Customers | A colleague without the ticket could request an order correction on it | Refused; only the current worker can |
| Customers | A stored refund reference was visible to more people than needed | Only correction reviewers and Finance see it |
| Customers | A second pending correction was possible with a different or blank linked record | Refused |
| Customers | Long unbroken names and links ran out of dialogs | They wrap |
| Sign-in | With Redis down, about 20 correct sign-ins at once froze the API for 30 seconds | They all work |
| Sign-in | One dropped connection while the person changed left a tab stuck on its opening screen | It keeps trying |
| Sign-in | Signing in again in another tab made every save in the first tab fail | The first tab carries on for the same person |
| Sign-in | The next person could land on the last person's page | They start on their own first page |
| Demo mode | Quick role switching could show the wrong person | Only the last choice counts |
| Categories | The list took seconds to open with more than 100 categories | One pass; 400 categories open in under two seconds |
| Demo mode | Two tabs choosing a role at the same instant could leave one on the sign-in page | Both follow the person who is signed in |
| Names | "O'Neil" with two kinds of apostrophe, or two kinds of dash, counted as different names | Treated as the same name |
| Start script | The served interface could be older than its source | It is rebuilt at start when the source is newer |

## Faults found while building M05

- The background worker started without its scheduled deadline checks. Fixed; a test now starts the real worker.
- Many saves at one moment could show a false conflict. Saves now take turns after three clashes; 30 at once all succeed.
- Reassigning a refund follow-up left the refund's attempt list out of date. Found by comparing random changes with the reference, and fixed.

## Independent check of M05 New Query

The agent compared 1,596 random entries with the reference and found no difference. 120 simultaneous saves gave 120 tickets. Permissions, audit and the safety and payment rules held. It confirmed nine defects. The module passed on the third check. The last two rows below were found during the rechecks.

| Defect | Rule | Now |
|---|---|---|
| "Received at" moved by itself while an entry waited, hiding a missed deadline | MD-03 | The time first shown is kept |
| Demo mode: switching role within a second passed the entry to the next person | BR-14 | An entry stays with its writer |
| A slow save brought the saved entry back as unsaved | M05.04 | It cannot return |
| A lost reply followed by a change could create a second ticket | M05.04 | The saved ticket is named; a second one needs a choice |
| A product archived while the form was open blocked saving | M05.02 | It can be replaced |
| A topic archived while the form was open left a row nobody could change | M05.02 | Its lists open again |
| A year typed as 0026 gave a server error | M05.02 | Refused with an explanation |
| A very long entry was silently not stored | BR-14 | The limit is higher and the form says so |
| More than 60 questions failed without a reason | M05.03 | 200 are accepted, and the limit is explained |
| After a lost reply, repeating the save brought the saved entry back as unsaved | M05.04 | It is removed; a newer entry stays |
| A stuck store blocked saving, and a quick return opened an older entry | BR-14 | Waiting is limited to four seconds, and the newest entry opens |

## Independent check of M06 All Tickets

The agent compared about 9,400 steps of random ticket work with the reference, plus 3,829 correction steps and 2,378 remedy outcomes. The only difference is the order of two history entries, listed under "Differences". 312 role and market checks gave no wrong permission, and 4,021 random calls gave no server error. People acting at the same moment always gave one result.

It confirmed nine defects in the first check, five in the second and five minor ones in the third. All are fixed. The last five fixes were tested with the agent's own scripts and new browser checks. A fourth independent check was not run. Two rows were found while retesting: words lost in the top search, and the refused quick second press.

| Defect | Rule | Now |
|---|---|---|
| Slow typing in the ticket search lost letters and the cursor | M06.01 | Both stay |
| Words typed while an update was saving disappeared | BR-14 | They stay as the next update, also after a reload |
| A colleague's change was not announced after one's own dialog action | M06.03 | It must be reviewed before saving |
| New tickets were listed last | M06.01 | They are first, as in the reference |
| A deadline passing while a follow-up form was open blocked saving | MD-03 | It saves; the missed deadline stays on record |
| Staff choices did not show roles | M06.02 | Roles are shown |
| Add follow-up opened on resolved and closed tickets | M06.05 | Refused before opening |
| A cleared update came back after a reload | BR-14 | It stays cleared |
| A malformed ticket or customer address hung or gave a blank page | M06.01 | It gives a message. Any page that fails now says so and leaves the menu usable |
| After a lost answer, a retry could save the same update twice | M06.04 | The desk recognises the saved entry; only added words remain |
| Clear filters straight after typing left the search word showing | M06.01 | The box is emptied |
| The notice about a colleague's change could disappear after an approved order correction | MD-12 | It counts entries by others and stays |
| While settling a lost answer, extra words, a shorter text, a changed type or a second tab's words could be lost | BR-14 | Only identical saved words leave the box. Anything else stays, with a message |
| Words added after returning during a save could be lost on reload | BR-14 | They stay |
| A failed page kept its message when the same menu item was chosen | M06.01 | It opens again |
| A quick second press after "already saved" was refused | M06.04 | The form waits for the refreshed ticket |
| Words typed in the top search while a page was loading were lost | M06.01 | They stay |

During two early comparison runs, the reference page requested its fonts from Google's font servers. The agent reported that no ticket data was sent, and it blocked outside requests afterwards. This build uses its own fonts.

## Decision for the owner

An agent who guesses a customer's exact stored refund reference gets a different message from a wrong guess, so the guess is confirmed. The approved reference behaves the same way, so it is unchanged. A neutral message would close it.

## Differences from the reference to review


- Real sign-in replaces the role menu. The role menu exists only in the separate demo mode.
- User, role, download-market and reset decisions ask for the password again after 15 minutes. An access change ends that person’s open sessions.
- Renaming a Country Manager keeps their extra download markets. The reference cleared them when the stored role order differed.
- Invitation and reset links are written to `work/var/mail/` on this computer. No email is sent.
- The stored refund identity reference is visible only to correction reviewers and Finance. A requester sees only the value they proposed.
- Unsaved New Query entries are kept on the server for 14 days, private to the person who typed them, and removed on saving.
- "Bank  dispute" typed with two spaces is recognised. The reference misses it.
- "Deadline missed" is recorded by a scheduled check, so its history entry names the system and not whoever opened a screen. When an urgent Finance check passes its deadline, "Deadline missed" is written before "Finance review escalated"; the reference timer writes them the other way round. The person who held the check at the deadline is therefore the one recorded.
- A reminder alert is announced once per person and reminder time, across tabs, reloads and downtime. The reference repeats it in every tab.
- When an overdue Finance check moves to another person, the missed deadline stays with the person who held it. The reference page can name the new owner.
- Searching follow-ups never confirms Finance proof details to people without Finance access.
- An unfinished ticket update is kept on the server for 14 days, private to its writer. The reference keeps it only while the page is open.
- "Remedy outcome confirmed" accepts only Return and Replacement requests. The approved form offers only those; the server now enforces it.

## Independent check of M08 Follow-ups

A separate agent compared 7,200 list and 720 reminder results with the approved code (no difference) and repeated D14, D15, H04 and H05 in the browser. It confirmed six defects. Each now has its own test.

| Defect | Level | State |
|---|---|---|
| Search could confirm bank references and outcomes of a Finance check to people without Finance access, once those fields are stored (M10) | Medium | Fixed: only details already shown on the ticket are searched |
| A reminder alert and a "saved" message replaced each other | Medium | Fixed: the alert waits, then has its full time |
| Search words were lost when a ticket was tapped straight after typing | Low | Fixed |
| Keyboard focus left the dialog when one dialog replaced another | Low | Fixed |
| "Deadline missed" was signed by the next person to act | Low | Fixed: signed by the system |
| A desk opened in a hidden tab announced late | Low | Fixed |

Found while fixing: a dialog opened straight after closing another could appear empty (fixed). Two browser tests acted before the page was ready and were corrected to wait.

**First recheck.** Four of the six fixes held fully. It confirmed four more defects, each now fixed with its own test:

| Defect | Level | State |
|---|---|---|
| On a slow connection, a late save or a late dialog closed or replaced a different form, and its typed words were lost. Older than M08 and shared by all screens | Medium | Fixed for every dialog in the desk; a save that fails after its form was closed is now reported |
| A date in the first hours of year 1 gave a server error (introduced by an earlier fix) | Low | Fixed: refused as invalid |
| An alert waiting behind a save message was lost on reload or sign-out, or replaced by a newer one | Low | Fixed: kept for the same person until read, and totals add up |
| Typing a search and tapping Next at once lost the search | Low | Fixed on Follow-ups and All Tickets |

**Second recheck** by a different agent. It confirmed ten more defects, in code that did not use the shared dialog handling. Nine are fixed, each with a browser check that fails on the previous build and passes now (`browser/slow.cjs`):

| Defect | Level | State |
|---|---|---|
| New Query: a late save pulled the person off the page they had moved to | High | Fixed |
| Two staff changes waiting for the password: one was lost without a word | High | Fixed: one answer saves both, and either loss is reported |
| A dialog with customer or ticket data could stay over the sign-in page | High | Fixed for slow dialogs, slow sign-out and ended sessions |
| A ticket update or New Query that failed after leaving the page was not reported | Medium | Fixed |
| A late password check opened over a different form without explanation | Medium | It still opens, because the change needs it, but now says it belongs to an earlier change |
| "Keep reading" in the takeover dialog did nothing (introduced by the previous fix) | Medium | Fixed |
| A second press on five plain buttons sent a second change, or said nothing | Medium | Fixed: one change, and the person is told |
| A reminder alert was used up in a hidden tab or behind the sign-in page | Medium | Fixed: only visible time counts |
| Next pressed while a new filter was loading skipped its first page | Low | Fixed on both lists |
| Year 1000 is accepted as a date | Low | Not changed: see Known limits |

**Recheck of these ten.** Nine held on the original steps; year 1000 stays a documented limit. It confirmed five more defects, four of them ways New Query could lose words typed while a slow save was running. All five are fixed, and their checks fail on the previous build:

| Defect | Level | State |
|---|---|---|
| A finished save closed whatever dialog was open, and its typed words were lost (introduced by the previous fix) | Medium | Fixed: the dialog stays and the new ticket is announced |
| "Back to customer check" during a save did not count as leaving, and the next customer's address was lost | Medium | Fixed |
| A failed first save put its old entry back over a newer one | Medium | Fixed |
| Words added after returning to the page were removed when the first save succeeded | Medium | Fixed: each entry carries a version, and a save removes only the version it saved |
| An alert already read could show again after the tab was hidden | Low | Fixed |

The independent check of My work covered these five as well, and all of them held.

**For the owner to decide:** during a pending takeover the current worker can still add a new customer question with its follow-up, as in the approved app. M08.03 says a takeover "cannot be bypassed with an extra commitment". The approved behaviour is kept until decided.

## Independent check of M01 My work

98 counts, 70 card and tab checks and 35 hand-over checks agreed with the full lists, the database and the approved page. Every race for the same work had one winner, and looking at a ticket changed nothing. One defect was confirmed:

| Defect | Level | State |
|---|---|---|
| One failed answer after changing tab emptied the page for up to 30 seconds | Medium | Fixed: both tabs arrive together, a failed refresh leaves the page as it was, and a failed first load offers Try again |

It also suspected that words typed in New Query while the new ticket's page was still loading would be left behind without a message. The entry form now closes first. The fixes to this defect and suspicion were tested by the builder only.

**Not checked yet:** the "Rejected — action needed" card with a real rejected request, because request decisions arrive with M07. The comparison with the approved code covers it with prepared records.

**Difference from the approved page:** "+ New query" appears only for people who may record contacts.

## Known limits

- When access is removed while a page is open, the server refuses everything at once, but records already on screen can stay visible for up to a minute, until the next refresh.
- Leaving New Query during a slow save and coming back before it finishes shows the saved entry until the page is left again. Saving it again opens the same ticket; it never makes a second one.

- The server accepts any real date from year 1000 to 9000. New Query itself starts at year 2000; the ticket update form has no such limit, but asks for a reason when a contact predates the ticket.
- If your own ticket update is still saving when you open Change status, the status form asks you to reopen it, because the ticket has changed since.
- Reminders: if the server records an alert as announced but its reply is lost on the way, only the Reminders count shows it.
- For M10: the approved code writes the Finance proof reference into the ticket history, where any reader could find it by searching. The Finance check must keep that reference out of the shared history.
- Follow-ups: Export matching tasks and the missed-task export arrive with M14, and the other report filters for "Missed in period" with M12. Open related action opens the ticket until the service modules are built.
- If the desk cannot be reached while an unfinished update is being kept, the words stay in the box but are lost if the page is then reloaded. The next keystroke tries again.
- On the ticket page, Email conversation, Shopify order, Review request, AI reply draft, Call customer, Request service action, Linked service requests, Verify payment and View dispute arrive with their own modules. Export all matches arrives with M13 and M14.
- The history import is the synthetic demonstration batch. Reading real files is not built.
- Record search scans in memory. It suits the demo volume and has not been measured at scale.
- Not tested yet: Redis or database outage on the full screens, backup and restore, a real screen reader, colour contrast.
- Role, category and product names cannot contain emoji that carry a hidden variation mark. A Greek and a Latin letter that look the same still count as different.
- If the server takes more than three seconds while the demo role is being changed, the last words typed in New Query can be lost. They are never shown to anyone else.
- Two tabs open on the same unsaved New Query entry: the last one to type wins. They cannot create two tickets by accident.
- Docker files are not written. Docker is not available here to test them.

## Independent check of M02 Email inbox

A separate agent compared random email work with the approved code (25 runs, no unexplained difference) and tested roles, markets, simultaneous events, interruptions and hostile input. It found no permission leak, no reply to a wrong recipient and no message wrongly counted as answered. It confirmed five defects. Each is fixed and has its own test. The agent has not rechecked the fixes.

| Defect | Level | Now |
|---|---|---|
| If a stored draft could not be read, the box opened empty and new words replaced the draft. Also possible for ticket updates and New Query | Medium | Nothing can be typed until the draft is read; the page keeps trying and says so |
| Words typed while a reply was being queued lost their language and "Acknowledgement only" choice | Low | The choices stay with the words |
| Language or "Acknowledgement only", chosen before the first word, was not kept | Low | Kept |
| The conversation did not show the customer history line | Low | Shown, with View history |
| New mail landed on the last page of a long inbox | Low | Newest customer mail is first (see below) |

Also corrected from its minor notes: the browser's Back closes a dialog that belongs to the page just left; the inbox filters return when coming back through the menu; a reply made only of invisible characters is refused.

Found while retesting: Escape pressed in the same instant a dialog changed could bring the dialog back and block the page. It affected every screen and caused two follow-up browser checks to fail once. Reproduced with a test, then fixed. In that same run one session check also failed once; it passed in the seven runs since, and its cause was found while testing M03 (see below).

Staff cases C01, C02, C05, C06, C10, C11, C13 to C17, C32 and C38 were replayed. Staff acceptance stays blank.

### M02 differences to review

- The inbox lists 25 tickets a page, newest customer mail first. The reference shows every row on one page, oldest first; with pages, new mail would have stayed out of sight.
- A reply being written is a private draft kept on the server for 14 days. The reference keeps it only while the page is open.
- One reply per ticket can be open at a time. The database enforces it as well as the desk. Stored email text, sender, recipients and authorship cannot be rewritten or deleted.
- "Try incoming email" and the outcome buttons appear only for people who may use them. The reference shows them to more people and then refuses.
- The outbox lists the latest 50 attempts and every open one.
- Messages for a mailbox outside the approved three are held in Exceptions.
- No mailbox is connected. Raw provider events are accepted only by the test desk, unsigned. Verifying a real provider's signature is a release item.
- A customer's own address is accepted as CC, as in the reference.

### Not checked for M02

Real delivery, a real screen reader, browsers other than Chromium, and the backup person acknowledging an archived-market referral first.

## Independent check of M03 Calls

Two separate agents checked this module, one on the server rules and one on the screens. The server agent compared more than 100 random days of calls with the approved code, tried every role on every call action, repeated and raced actions, and sent hostile input. It found no wrong permission and no lost or duplicated record. The screen agent compared the text, buttons and fields of every call screen and dialog side by side. The confirmed defects are fixed and each has a test. The agents have not rechecked the fixes.

| Defect | Level | Now |
|---|---|---|
| A query started from a call stayed tied to that call when the agent later pressed "+ New query" for something else. The wrong ticket could carry the call | High | "+ New query" lets go of the call. The form names the call and offers "Not from this call" |
| A ticket waiting for the caller check had no button to open the call | Medium | "Review call" added, as approved |
| "Save and start a separate ticket" was offered on a call query | Medium | Hidden, as approved |
| "Save as a separate ticket" led nowhere for a call query | Low | Not offered |
| "Capture call questions" did not name the call | Low | Named |
| A changed channel was not set back to Call when the contact changed | Low | Set back |
| Text limits counted an emoji as one character; the approved code counts two | Low | Counted as approved, in every module that has such a limit |
| The call list and pilot setup read every stored call: 1.2 and 6.4 seconds at 12,000 calls | Speed | Only the page shown and the unfinished calls are read. A test holds both under two seconds together at 12,000 calls |

Also corrected from the minor notes: the question form refuses a call that is not on that ticket; a request naming both an email and a call is refused; every audit entry about a call is filed under that call; the list refreshes at once after a refused save.

Found while retesting everything:

- **Email conversation dialog.** The M03 work broke it: it could not open. The existing Inbox checks caught it before anything was saved to the branch. Fixed.
- **Two people in one browser.** When someone signed in from a second tab, automatic refreshes in the first tab could load the new person's records while it still showed the first name. Saving was already refused. Each answer now says whose it is, and a tab drops answers meant for someone else. It affected every module. A new check fails on the old code and passes now.
- **The unexplained session check.** An automatic refresh can fall between one person signing out in a second tab and the next signing in. The first tab then rightly asks for a sign-in and keeps the form covered. The check did not expect that. The server log shows it, it was reproduced on purpose, and it now has its own check.
- The session checks open many pages at once and now run on their own. Sharing the machine made them time out.

Staff cases for calls were replayed in the browser suite. Staff acceptance stays blank.

### M03 differences to review

- Calls are listed newest first, 25 to a page. The reference shows one page, oldest first.
- A query started from a call names the call and can be released from it. The reference shows neither. "+ New query" keeps ordinary unfinished work; the reference starts blank.
- The call note is a private draft kept on the server for 14 days. The reference keeps it only while the page is open.
- If a call moved on elsewhere, it reopens showing where it is now. The activity list also shows the reason for a correction or handover.
- "Review pending ticket" opens that ticket for anyone who can read it. The reference sends people who are not the call agent to New Query.
- One live conversation per agent is enforced by the database as well as the desk. Events that arrive at the same moment are retried, not lost.

### Not in M03 yet

- "Export call logs" arrives with M14, and the CloudTalk connection card with M15.
- No telephone provider is connected. Raw call events are accepted only by the test desk, unsigned. Verifying a real provider's signature is a release item.

### Not checked for M03

Real calls, French calls in the browser, more than one page of calls in the browser, a real screen reader, and browsers other than Chromium.

## Independent check of M07 Ticket Requests

Two separate agents checked this module, one on the server rules and one on the screens. They found no half-saved decision, no lost update and no wrong access by role or market. The confirmed defects are fixed and each has a test. The agents have not rechecked the fixes; that recheck is part of the M09 gate, because M09 builds on them.

### Rules

| Defect | Decision | Level | Now |
|---|---|---|---|
| When a colleague revised a no-return request, the manager who first asked for it could approve it | MD-01 | High | Nobody who asked in any revision may decide it |
| Rejecting a change brought the older approval back without holding its unit in between, so two approved replacements could cover one purchased unit | MD-02 | High | The unit stays reserved while the change is open |
| The same order typed as `# 1001`, `##1001`, in wide digits or with another dash was not recognised | MD-02 | High | Recognised as one order, in the desk and in the database |
| Evidence made only of invisible characters was accepted for waivers and extra replacements | MD-02 | Medium | Refused |
| A no-return request waiting for information could not be answered once no independent manager was left | MD-01 | Medium | The answer sends it to the escalation queue |
| Rejecting the second of two open changes left no request in force | MD-02 | Medium | The last approved scope returns |
| A request decided within seconds of a manager becoming available kept saying "Escalated" | MD-01 | Low | Cleared with the decision, and kept in its history |
| A long reason with answers could not be revised | | Low | Accepted |
| Searching requests took over three seconds with 3,000 extra requests | | Speed | Tickets and customers are read once; not timed again |

The first six also exist in the approved demo code. The desk follows the approved decision text.

### Screens

| Defect | Level | Now |
|---|---|---|
| A manager with step 1 open could approve after the customer's answer had changed the request, without seeing it | High | The decision covers only what step 1 showed; otherwise it opens again |
| A decision that failed after the dialog was closed gave no message | High | Reported |
| A double click on "Review decision" recorded the decision and skipped the confirmation | High | The confirm button waits half a second |
| Back after "This request changed" kept showing the old request | Medium | Reads it again |
| Back worked while a decision was saving | Medium | Waits |
| Reason and evidence were lost when switching choices | Medium | Kept |
| A consent tick came back after changing the decision and back | Medium | Must be ticked again |
| Past deadline refused only at the last step; second Enter closed the dialog; an old search hid a ticket's own requests; no sign while linking a duplicate; focus lost after removing a line or signing in again | Low | Fixed |

### Decided by the owner on 30 December 2026

Both recommendations were accepted. See "Three rules the owner changed" below.

1. **May a manager approve their own waiver of a whole return?** The approved demo allows it and so does this build. When the waiver covers everything on a "return first" replacement, the effect is a replacement without a return, which MD-01 says needs a second person. Recommended: require a second person in that case.
2. **How many items may a replacement send when a return is expected?** The approved demo sets no limit: one item back and 50 out is accepted if a manager approves. MD-02 limits only replacements without a return. Recommended: limit it to the quantity bought.

### M07 differences to review

- Escalated requests are given to an available manager by the system, signed "Workflow". The reference does it when someone opens a page.
- Requests are listed newest first, 25 to a page.
- Opening your own no-return request to decide it is refused and the attempt stays in its history.
- A rejected change cannot be revised; revise the approved request instead.
- If a colleague is working on the ticket, the request form offers a takeover first.
- If the ticket changes while a request form is open, the form cannot be saved and must be opened again. The reference has the same rule.

### Recheck of M07, 30 December 2026

A separate agent rechecked every fix with M09 built on top. The 13 screen fixes hold (read in the code, one small gap closed). Of the 9 rule fixes, 4 held fully and 5 failed for a close variant. It found nine defects. All are fixed, with tests in `backend/tests/test_m07_revisions.py`.

| Defect | Decision | Level | Now |
|---|---|---|---|
| A manager's rejected no-return request did not count when a colleague asked again, so that manager could approve it | MD-01 | High | Everyone who asked in any earlier revision, rejected ones included, is excluded, at the decision and at dispatch |
| After two or more changes to a return its refund could never be released | MD-02 | High | Only the scope in force and the newest change can hold money |
| A replaced scope took its units back when a later change was opened | MD-02 | Medium | Once replaced, it never comes back |
| Characters nobody can see could make one order look like two, so two parcels could leave | MD-02 | Medium | One order, in the desk and in the database |
| A parcel could not be received while two changes were open | MD-02 | Medium | Received against the approved scope |
| A linked duplicate contact kept showing the old revision | MD-02 | Medium | It follows the current one and its shipment |
| Blank-looking characters were accepted as evidence | MD-02 | Low | Refused |
| A reason that had grown past 20,000 characters could not be revised | | Low | Up to 100,000 |
| Two changes could carry the same revision number | | Low | Every revision has its own |

Several of these, the blocked refund among them, are also in the approved demo code. The desk follows the approved decision text.

`1001.`, `No. 1001` and `Order 1001` still count as different orders from `1001`. A verified Shopify link removes that risk.

### Not checked for M07

The "Review changed order" dialog and more than 25 requests in the browser, a real screen reader, real phones, and browsers other than Chromium.

## Independent check of M09 Logistics

M09 covers returns, receipts, unmatched parcels, replacement shipments, cancellation checks, refunds, disputes and Finance's check of a reported payment dispute. It records what happened elsewhere. It sends no money, parcel or message.

Two separate agents checked it, one on the server rules and money and one on the screens.

**What held:** no way to pay more than an order's recorded balance; 252 write attempts by role and market without a wrong permission; 2,425 hostile inputs; 13 races repeated 3 to 6 times each; closed tickets; dates out of order; about 390 random runs beside the approved code, where the only differences were four runs in which the desk also closes a replaced scope's leftover task. On screen: wording, field order, choices and endings match the approved demo except as listed; no entry was lost on a refusal; nothing was saved twice.

### Defects found and fixed

| Defect | Decision | Level | Now |
|---|---|---|---|
| A receipt form opened before the return was changed to another product was saved as receipt of the new product, and its refund could be paid | MD-02 | High | Refused. The count must be made against the current items |
| Payment evidence kept with Finance became readable once it was repeated in a dispute update | MD-07 | Medium | Withheld wherever it is repeated, in the ticket history too |
| After a refund revision, search confirmed that Finance's payment proof existed | MD-07 | Medium | Not found by people who may not read it |
| An impossible amount caused a server error | | Medium | Refused |
| Receipt history did not show the warehouse's own time | | Low | Shown |
| Registering an RMA from Replacements stayed on Replacements | | Low | Opens Returns |
| Finance checks offered "Open ticket" instead of the approved "View task" | | Low | View task |
| Register dispute gave no reason when the finance owners could not be loaded | | Low | Says so, with Try again |
| A parcel reference was lost when the arrival date was changed and changed back | | Low | Kept |
| Paging a list lost the keyboard position | | Low | Kept |
| A long RMA reference pushed the dialog sideways (also in the approved demo) | | Low | Wraps |

### Decided by the owner on 30 December 2026

The recommendation was accepted. See "Three rules the owner changed" below.

**May two customers' tickets for one order number hold different original payments?** The approved demo allows it and so does this build. In the check, one ticket was verified at 162 and paid, the other at 500 and 300 of it was paid. Recommended: hold the second refund until Finance has settled which amount is right.

### Recheck of the M07 and M09 fixes, 30 December 2026

A third agent attacked the fixes. It ran 78 random chains of 150 to 250 steps over up to three tickets on one order. No return went above the quantity bought, no unit was sent twice, and nothing was paid above the captured total. It still found two ways to refund the same unit twice within that total, and four smaller faults. All are handled, with tests in `backend/tests/test_m09_same_goods.py`.

| Defect | Decision | Level | Now |
|---|---|---|---|
| A return was refunded, then revised, and the revision could be refunded again (also in the approved demo code) | MD-02 | High | One refund covers every revision. It can be moved to the new revision with what was already paid |
| A cancellation that came too late was refunded through its return, then recorded as stopped after all and refunded again (also in the approved demo code) | MD-02 | High | A late cancellation and its return share one refund. Once goods came back or a refund exists, "stopped before dispatch" is refused |
| An approved cancellation stopped holding other refunds while a change to it was undecided (also in the approved demo code) | MD-02 | Medium | It holds until the change is approved |
| An invisible customer update completed a dispute | | Medium | Refused, for every reason, note and evidence field |
| Two references that differ only in Greek or Turkish capitals were treated differently by the desk and its database | | Low | Alike |
| Ordinary notes were hidden when a word contained a payment word | | Low | Plain words count only as whole words |

One report is kept as it is, by the owner's decision: text a person writes for colleagues or the customer is shown as written, even when it quotes Finance's evidence. This covers the customer update, a manager's decision note, the reason for moving a task and the evidence of a payment attempt.

Decided by the owner on 30 December 2026: payment evidence that a person quotes in their own text stays as written (see the last paragraph above).

### M09 differences to review

- Lists show the newest first, 25 to a page. The reference shows the oldest first on one page. Each tab keeps its own search.
- Choosing a ticket for a refund or a dispute is a searchable list of up to 50.
- The payment reference, Finance's receipt proof and the notes of its dispute check read "Kept with Finance" for people without finance or dispute access or manager authority, and searches do not find them.
- People without dispute access see a dispute as text instead of a form that would be refused.
- Money and goods buttons follow the person's market and are hidden on resolved and closed tickets.
- A waiver cannot be asked for while an early arrival waits for its supervisor.
- A follow-up on a return confirms with a short message.
- The database refuses a second use of the same RMA, shipment or payment reference, also when it is typed with other spacing, dashes or hidden characters.

### Not checked for M09

Two people at once in the date-check, cancellation and waiver dialogs on screen, a real screen reader, real phones, and browsers other than Chromium. No payment provider, carrier or warehouse is connected.

## Independent check of M15 Connections

M15 rehearses the three mailbox and store connections and the AI provider set-up, and looks up synthetic Shopify orders to link them to a ticket or start a new query. It opens no connection and takes no key.

A separate agent checked it: 164 random runs beside the approved code (links, stores, corrections, requests, refunds and mailboxes, most of 80 steps), 8 mailbox runs of 110 steps, 45 odd searches, a role and address matrix, 23 cases of an order or ticket changing between review and save, races, and the screens at 1440, 768, 390 and 360 pixels. One random run differed, on the stricter no-return approval rule already recorded for M07.

| Defect | Level | Now |
|---|---|---|
| Choosing an order for the same customer kept the size of the product chosen before, so a Replacement tap could be saved as "8 litres" | Medium | The size starts again with the new product |
| A phone number pasted with non-breaking spaces found no orders | Medium | Found, and a local number still asks for its country code |
| Extra fields such as an API key were ignored instead of refused on the store check and the order link, and some names were not recognised | Low | Any field a form does not have is refused, whatever its name |
| A key typed into a web address was written to the audit | Low | Only known store names are written |

### M15 differences to review

- Reviewing an order **without a ticket** shows no "Identity evidence" box, because the approved page throws that text away. With no known customer it also shows no tick boxes, because there is nobody to confirm.
- "Use for new query" keeps what was typed when the order belongs to the same customer. The approved page starts again.
- Order numbers are compared without looking at spacing, dashes or hidden characters.
- Connections activity leaves out ticket events for people who may not read tickets.
- Three sentences were changed because they would be untrue here, for example "No request leaves this support desk."
- "Shopify order" is offered to everyone, as in the approved page, and the server refuses people without the permission.

These approved behaviours were kept and may deserve a look: a reply already queued can still be marked accepted while its mailbox is paused; an order can be linked by someone who is not working the ticket, also on a closed ticket; after an order correction the old link stays visible until a new one is made.

### Not checked for M15

A change of market or a deactivation during an open session on these screens, linking on a ticket whose market was archived, the order of keyboard focus inside the dialogs beside the approved page, a real screen reader, real phones, and browsers other than Chromium. No Google, Shopify, OpenAI or Anthropic account is connected.

## Independent check of M11 Knowledge Base and M16 Automation settings

M11 keeps guidance articles, their approved versions, question suggestions and AI drafts. M16 holds the rules for those drafts and the pause. Drafts come from the synthetic articles. No AI model is called, and nothing is sent, approved, paid or closed automatically.

One agent checked both. It tried all 17 server routes as 8 people, access lost during a session, four rounds each of competing publishes and of a pause against "Use in reply", hostile text, the screens at 1440 and 390 pixels, and 600 extra articles.

| Defect | Decision | Level | Now |
|---|---|---|---|
| A ticked "Pause all AI draft generation and use" could untick itself when other settings changed, and the next save left AI running | MD-06 | Medium | Unsaved choices stay beside the newest settings, with a notice |
| A person's own words could end up in the reply box labelled "AI-assisted", from a second window or a late autosave | MD-06 | Medium | Late text from another version of the box is refused, with a visible notice |
| Plain injury reports such as "cut herself on the tap" and "got an electric shock" were offered a routine draft (also in the approved demo code) | MD-06 | Medium | Routed to a person, as are double charges and legal threats in plain words |
| Starting a revision for one store hid guidance still in force for the others (also in the approved demo code) | Baseline | Medium | The version in force stays readable; the revision stays hidden |
| Unsaved article text was lost on Escape or Back | | Low | Kept in the same window, not after a refresh |
| Keyboard focus was lost after saving the settings | | Low | Kept |
| Widening an article to all stores was not confirmed | | Low | Asks first |
| Questions without a suggestion were left out silently | | Low | Listed in the dialog |
| Search ignored topic, product, store, language and accents | | Low | Covers them |
| A long title without spaces stretched the table | | Low | Wraps |

### M11 and M16 differences to review

- The added injury, double-charge and legal phrases go beyond the demo's word list. They can only send more cases to a person.
- An article in a market the person may not read answers "not found".
- Published versions, and the text and sources of a generated draft, cannot be changed afterwards. The database refuses it.
- "Use in reply" replaces the words in the box after a warning. The replaced words stay on file and are not shown.
- Unclear or risky messages get no question suggestions; a person records them.
- Limits: title 300 characters, article 50,000, reply 20,000.

### Not checked for M11 and M16

Suggestions inside New Query were not covered by the independent agent. A real screen reader, real phones, and browsers other than Chromium were not used. The demo's phrase recogniser is not a trained model, so its accuracy on real messages is unknown.

## Independent check of M10 Review requests

M10 records review preferences and simulated invitations, and keeps a task open until a provider confirms that an unwanted invitation was stopped. It sends no invitation.

A separate agent checked permissions, races on both API processes, repeated requests, exact deadlines, archived countries, hostile text and the screens at 1440 and 390 pixels.

| Defect | Decision | Level | Now |
|---|---|---|---|
| After two customer records were merged, tickets of the merged-away record did not know what the customer had asked. An opted-out customer could be invited, and undoing the merge lost the opt-out | MD-07 | High | Wishes, invitations and provider blocks count for all linked records. Undoing a merge restores each record's earlier answer |
| A provider acceptance in the same minute as the confirmed stop was treated as older, so no new check opened (same comparison in the approved demo) | MD-07 | Medium | Counts as a tie and opens a new check |
| A true provider time in the minute of the request was refused | | Low | Accepted |
| A half-typed acceptance time was saved as "left blank" | | Low | Must be completed or cleared |
| A refused acceptance time was erased | | Low | Stays in the form |
| "Prepare request" kept showing old facts after a refusal | | Low | Reads them again |
| An expired product request was not shown as held until the clock ran | | Low | Shown from the exact cutoff |
| Provider blocks did not follow a merge | | Low | They do |

### M10 differences to review

- Giving permission again needs access to every market whose opt-out it lifts.
- A merge stops waiting invitations if either record opted out. Undoing the merge does not start them again.
- Recording a result, cancelling or skipping is refused if a colleague changed the invitation first.
- As in the approved page, the list of resolved and closed tickets stops at 25 rows without saying so.

### Not checked for M10

Every combination of open return, refund, waiver, dispute and safety state on a closed ticket, calls linked to a closed ticket, a side-by-side run of the merge cases beside the demo, a real screen reader, real phones, and browsers other than Chromium. No review provider is connected.

## Independent check of M12 Insights and M13 AI insights

A separate agent compared about 14,000 M12 figures with its own recalculation from the database, over 82 filter and date combinations, and found no wrong number. The faults were in how the screen handled filters, slow answers and errors.

| M12 defect | Rule | Level | Now |
|---|---|---|---|
| After a notice that the category list had changed, clicking a ranking opened every question instead of that group (15 tickets expected, 49 shown) | M12.03, R13 | High | It opens the group that was clicked |
| A second filter chosen before the first had loaded removed the first, and the old figures stayed without any sign | MD-09 | Medium | Both are kept. Old figures fade and cannot be used while new ones load |
| When Questions failed to load, the Tickets tab did nothing | | Medium | It works, with a message and "Try again" |
| The open filter panel was wider than a phone screen (the demo's is too) | | Medium | It fits |
| A start date near the year 1000 gave a server error | | Low | Refused with a message |
| Filters that no longer exist were applied without being shown | MD-08 | Low | They are named |
| Returning by the menu kept the filters but not the address, so a refresh or shared link showed other dates | MD-09 | Low | The address holds every choice |
| Keyboard focus was lost after changing report | | Low | It stays |
| Searching "category" or "rollup" matches every question | | Low | Kept: the demo does the same |

M13 and the export screens were then checked together. The results are under M14.

### Differences to review

- An impossible month answers "Choose valid From and To dates." Future dates are also refused by the server.
- Deleted categories are left out of the choices.
- "Include linked tickets" can be switched on in the exact ticket search itself.
- Activity in AI insights is shown 50 at a time. Someone with one store sees that store's name.
- The AI export button stays active with no activity and answers "There are no matching rows to export."
- "Missed in period" files repeat "All owners · All sources" in their criteria, as in the demo.

## Independent check of M14 Exports

One agent checked the export screens together with M12 and M13, another the server: every file kind, role and market, forwarded links, removed permissions, and volume (5,069 tickets and 10,000 questions; the full review file was 57 MB in 6.6 s). Neither found a file with rows, fields or IDs outside its owner's scope.

| Defect | Rule | Level | Now |
|---|---|---|---|
| Searching before a download could confirm payment evidence that Finance withholds, because two different "nothing found" messages were given | MD-10, MD-11 | Medium to high | The search looks only at what the person may read, and one message is used |
| Export pressed straight after typing a search on All Tickets downloaded every ticket | M14.01 | Medium | The file follows what is typed at the moment of the press |
| A one-market manager's AI insights was labelled "All three stores" (the rows were right) | MD-08 | Medium | Their store is named |
| Reset did not clear typed dates or search in Questions; Clear did not remove a half-typed date in AI insights | MD-08 | Medium, two defects | Both clear everything |
| When the browser refused the clipboard, a long file's preview held only its first part | | Medium | The whole text is shown up to 2 million characters |
| Refused exports with unreadable characters left no audit entry | MD-11 | Medium | They are recorded |
| A moved category widened ticket and missed-follow-up files without a word | MD-08 | Medium to low | Refused, as for questions |
| After midnight, ranking files no longer matched the screen | MD-09 | Low | Refused until the report is updated |
| Renaming a person could end all their earlier files | | Low | They stay valid |
| 11 more on the screens: progress messages, loading state, remembered filters, keyboard focus and wording | | Low | Fixed |

### Differences to review

- A file is kept on the server for 60 minutes and then deleted. The list "Your downloads" stays.
- A file stops as soon as a relevant role, permission or market changes, and does not come back.
- A ranking file asked for after midnight IST from yesterday's screen is refused with "A new day has started."
- Text starting with full-width `=`, `+`, `-` or `@` is also made safe for spreadsheets.
- For a person with one market, a search without a match always gives the same message, so it does not reveal whether another market has one.
- That person's follow-up file leaves out rows without a ticket or country, such as unidentified parcels, so it can hold fewer rows than the list. The demo does the same. AI setting changes without a ticket are left out of a Head of CS file for the same reason.
- Asking for a file's headers only (`HEAD`) is recorded as a download.
- The full CSV leaves out a few headings that are always empty: `previousId`, `proposedBalance`, `sourceOrderId`, `storeId`.

## Independent check of M17 Developer tools, M18 plan, sample journeys and navigation

| Defect | Level | Now |
|---|---|---|
| On a slow line in demo mode, one person's dialog could stay open under the next person's name. The server refused the next step | Medium | The dialog closes with the change |
| Journey steps pressed during a change of role could open for the wrong person, or not at all | Medium | The last step pressed wins |
| Developer tools and Exports kept an unattended desk signed in | Medium | Automatic refreshes do not count as use |
| "Background worker: Ready" while its scheduled checks were failing | Low | It says how many are failing |
| An untrue sentence on the plan page in demo mode | Low | Corrected |
| Master data lost its mark in the menu | Low | Marked |
| Choosing the page already open did not return to its top | Low | It does |
| An unknown address blamed the person's role | Low | "Page not found" |
| Customers and Service requests files had columns that are never filled | Low | Left out |
| The keyboard position was lost after a journey or a page button | Low | It continues from the page |

### Differences to review

- "System health" is an addition: database, cache, worker and waiting jobs, without any record text.
- Two sentences of the plan were changed because they would be untrue here.
- There is no "Reset demo" button on screen. `work/scripts/stack.sh reset demo` does it.
- Sample journeys exist only in demo mode.

### Not checked for these modules

Browsers other than Chromium, a real screen reader, real phones, custom roles on these screens, and copying in Safari.

## Acceptance tests

Four separate agents wrote one test per case from the approved lists, reading the requirement and not the code. The tests are in `backend/tests/test_accept_*.py`. `reports/TRACEABILITY.csv` shows each case with its result.

| Found by these tests | Rule | Now |
|---|---|---|
| An order number made only of spaces was ignored without a word (Service S15) | M05 | Refused with "Enter an order number or clear the field." |

## Three rules the owner changed (30 December 2026)

The approved demo allows all three. The comparison tests with the approved code still run, and only these refusals may differ from it (`OWNER_RULES` in `test_m07_requests_parity.py`).

| Module | Rule | Roles affected | Allowed | Refused |
|---|---|---|---|---|
| M07, M09 | A second person decides a waiver of a whole return | Managers; CS and Logistics who ask | A colleague decides; a part may still be self-decided | The asker, their second account, two halves asked for apart, a task or answer sent back to the asker |
| M07, M09 | No more units go out than were bought, with or without a return | CS, managers, Logistics | Up to the quantity bought, also as another product; a repeat of what comes back; one unit without a return on an unverified order | More in one request, more across several requests or products, more after the order changed. Checked at submission, approval and dispatch |
| M09 | A refund waits while another customer's refund on the same order records a different original payment | Finance, managers, CS | Either amount can be corrected by Finance and approved by a different manager, also after the first refund was paid | Approval, payment and bank credit of the later refund until the accepted amounts agree |

Tests: `backend/tests/test_owner_rules.py` (positive, negative and simultaneous cases) and `browser/owner-rules.cjs`.

An independent agent attacked the changes twice, with random chains, races and direct requests to the server.

| Found | Level | Now |
|---|---|---|
| A correction that was only proposed let the other refund be approved, and a bank credit be used, while the accepted amounts differed | High | Only accepted amounts count |
| The first amount could not be corrected while the other customer's return was still due or had been waived | High | A pure correction is allowed. Every payment still checks the return |
| Repeats could send 16 units for 4 bought | High | A repeat sends no more than comes back with it |
| Different products were not added together: 4 units for 1 bought | High | Counted together |
| A refund with a wrong currency held the other one with no way out | Medium | Only the amounts are compared |
| The follow-up stayed with the manager when Finance had to act, and the other way round | Low to medium | It moves, and the other ticket's history says why |
| Found in the recheck: a refund without a manager could block another customer's correction; the follow-up could reach an inactive manager, change a ticket's status without a trace, or name a refund already corrected | Low to medium | Fixed and tested |
| An approval stored before the quantity rule can need a fresh request that is itself refused | Low | Left. This build holds no real records |
| When every manager of a market asked for a part, nobody there can decide the last part | Low | Left. It follows from the rule; see `RELEASE.md` |

The fixes to the recheck findings were tested by the builder and with the agent's scripts, but not independently attacked again.

The owner then extended the second rule to replacements **without** a return. The same agent attacked that change. On a verified order it never got more first-time units out than were bought: 59 random chains, races, odd order lines, revisions and repeats.

| Found | Level | Now |
|---|---|---|
| On an unverified order each product still got its own unit, so four products gave four units | Medium | One unit over all requests without a return on that order |
| A product bought on two order lines was refused as if it was not bought | Medium to low | All its order lines count |
| A changed quantity of another product stopped an approved shipment although its units were still covered | Low | The shipment goes out. If they are no longer covered it is refused, repeats included |
| Recheck: on an unverified order an exchange blocked the one unit without a return, and a wrongly sent product could not be put right | Medium | Both work. The second needs evidence and the manager's acknowledgement, once per shipment |
| Recheck: a unit sent before the order was verified was forgotten when its product was not on the order, so two went out for one bought | Medium to low | It counts against the purchase |
| Units can be looked for on a used-up order line and refused although another line has some | Low | Left. It refuses too much, never too little. Asking from a ticket for the other line works |
| An order edit that moves the units to another line of the same product, or changes the ticket product's own quantity, asks for a fresh request | Low | Left. It refuses too much, never too little |
| Sending only another product is limited by the ticket product's quantity; the second unit of a shipment cannot be replaced again on its own | Low | Left, as in the approved demo; see `RELEASE.md` |

The recheck fixes were tested by the builder and with the agent's scripts and 25 of its random chains with order edits, but not independently attacked again.
