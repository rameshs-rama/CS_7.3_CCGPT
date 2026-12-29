# Phoenix Gravity Water Filters | Support Desk V7.4
© Owned by RAMA Pure Water Pvt Ltd

**Revision 18 • 29 December 2026 IST • International demo • UK, USA, France**

[Open the hosted prototype](https://support-desk-v7-international.ramesh-s325387.chatgpt.site) · [Read the UAT report](Phoenix-V74-Final-UAT.pdf) · [Trace the decisions](spec/Implementation-map.csv)

**GO for demonstration, staff review and developer handoff. Production remains NO-GO.** All 12 management decisions are approved and implemented in the demo. The staff acceptance sheets remain unsigned. RAMA domestic support is outside scope. No credentials or business systems are required.

## Start in Claude Code

1. Extract the entire ZIP into a new folder. Open the folder that contains CLAUDE.md, app, spec and tools. Preserve one clean copy for evidence.
2. With Node 22 installed, run `node tools/verify.mjs --tests` at this root. The check validates file integrity and reruns the 708 tests using Node alone. Expected counts are 708 passing and zero failed, skipped, cancelled or pending.
3. Start `node tools/preview.mjs` and open http://127.0.0.1:8474/ in a browser. Stop the preview with Ctrl+C. A reload resets simulated work, including approvals. The offline preview limits network access and may use a fallback font.
4. Open Claude Code here and use FIRST-TASK.md. Keep editable work in a separate copy. Use synthetic details only. Do not put customer data or credentials in a demo form.

## Where to look

| Need | File or folder |
|---|---|
| Full developer reading copy | Phoenix-Handoff.md |
| Current demo and automated tests | app/dist and app/tests |
| 12 approved behaviours, owners and decisions | spec/Approved-decisions.md, CSV and spec/Decisions.json |
| Current code anchors and matching tests | spec/Implementation-map.csv and acceptance/Decision-tests.csv |
| 24 modules and 120 development sections | spec/Modules.md, Requirements.csv and Requirement-map.csv in spec |
| Role defaults, observed permissions and approval checks | spec/Export-policy.csv and evidence/oversight |
| Proposed backend and retained controls | spec/Engineering.md, Operations.csv and Retained-rules.md in spec |
| Staff checks and module sign-off | acceptance/README.md, Staff-UAT.csv and Module-checklist.csv in acceptance |
| Actual files downloaded in Chrome | evidence/hosted/files and evidence/france/files |
| Reproduce UI and export checks | qa/README.md |
| Earlier build, design history and prior probes | baseline and archive, for comparison only |

Source commit `307d0c5d423a5a68bde9716ae459b72293ff3a49`. Deployment and release IDs are in evidence/release.json. The package contains the runtime, regression tests and separate QA material. It omits hosting credentials and platform deployment settings. The checksum list identifies the delivered files and is not a digital signature.


---

# Release evidence and limitations

**V7.4 revision 18 • 29 December 2026 IST**  
The hosted prototype and packaged demo are for review. Simulation uses an in-memory database with fictional transactions. It resets on reload. Approval of business policy, simulated checks and staff sign-off have separate records.

| Check | Observed | Evidence relative to evidence/ |
|---|---|---|
| Node regression | 708 pass, including 60 decision checks | final.tap |
| Additional runner batches | 45 without failure in the main and portable replays | logs/final.log and logs/portable-replay.log |
| Primary scenarios | 115 desk, channel, finance, handover, reports and admin cases, 25 service cases, four additional cases and three ledger closures | new, logs/service-ui.txt and logs/extra.log |
| Additional decision journeys | 9 intake, 6 returns and corrections, 8 triage | intake-ui-results.json, returns-ui-results.json and triage-ui.json |
| Role coverage | 384 checks across 8 isolated roles and 8 seeded profiles, 27 grants | oversight/Menu-evidence.csv, oversight/Grants.csv and oversight/Rendered-controls.csv |
| Approval checks | 210 simulations across 3 countries, 70 allowed and 140 refused | oversight/approval-scope-results.json |
| Chrome on hosted revision 18 | 24 module destinations opened as Super Admin. Desktop and narrow-screen checks. 27 CSVs and two JSON downloads in one session | hosted/results.json, hosted/Downloads.csv, hosted/validation.json and hosted/files |
| Additional market test | Two populated AI draft CSVs from a separate run. France excludes UK and vice versa | france/Market-check.csv |
| Local Chrome and other fixtures | Equivalent local Chrome run. Another 62 CSV files compared with 8 fixture snapshots | final-browser and supplement/additional.json |

## Interpretation

These layers overlap. The 60 MD tests are included in 708. Role coverage includes expected hidden menu entries and expected denials. Hidden entries did not involve a direct route click. The approval matrix exercises decision functions. It does not represent 210 staff conversations. Chrome was used for the hosted navigation and selected end-to-end journeys. The full regression and role matrices ran against the corresponding local source. The repeat-session folder contains the second hosted run’s results and checksums. The main download validator cross-checks operational rows against a same-session JSON snapshot and uses separate assertions for restricted projections, selected rows, rankings and aggregates. Repeating the complete JSON download preserved bytes in the same session.

The first hosted browser attempt timed out before the menu appeared. A longer readiness wait and independent reruns succeeded. The browser deliberately tried the revoked link under another role. The refusal was expected. A warning about external fonts on loopback reflects the restricted preview. Provider APIs, infrastructure capacity, production security, persistence and concurrent browser transactions remain untested.

## Evidence notes

- C01 uses new/channel-controls.json to confirm completion after all answers. C04 uses intake-ui-results.json for the confirmed callback reversal. C11 and C12 have no answer credit, represented by an absent value in the original fixture.
- C33 uses the separate populated France/UK proof. C38 uses the two independent closure orders in triage-ui.json. A18 and A19 verify open manager work and a held immediate resolution. A20–22 are supplemented by MD-06 routing checks. F09 includes the explicit synthetic provider date required by MD-07.
- Test fixtures now supply the new decisions' required evidence. The 648 carried checks remain in scope with updated expectations for deliberately changed behaviour. The prior archive preserves older results.
- Source-lines.csv gives a UTF-8 SHA-256 and excerpt of each current text line without its newline. The source itself remains canonical. Requirement-map.csv gives approximate locations by aligning old and current text. Confirm the current function and follow handlers before editing. A line index does not establish behavioural coverage.
- The demo sets an internal one-hour Finance reminder. The user records the provider's actual deadline. Historical timestamps use the form's minute precision. Account scope and field projections are demo defaults for server implementation review. Approved customer merges combine histories reversibly and preserve transaction IDs.


---

# Approved business rules | Phoenix Gravity Support Desk

© Owned by RAMA Pure Water Pvt Ltd

**12 of 12 approved and implemented in the revision 18 demo.** Approval recorded 29 December 2026 IST from the project owner’s explicit instruction in chat. This is the current decision record. It replaces earlier pending labels for these twelve cases, including the two findings raised in the handoff audit. Technical checks are recorded separately from operational acceptance. Production remains gated.

The unique keys MD-01 through MD-12 distinguish these decisions from the older BR rules. Original IDs are exact. For example, case D12 means late entry under MD-03. MD-12 means V-02, protected customer corrections.

## Delivery order

1. Protect injury reports, financial disputes, fulfilment, cross-market downloads and customer changes. Cover MD-06, 07, 01, 02, 11 and 12 first. Define shared identity and operating scope before applying them.
2. Protect commitments, genuine historical activity and callbacks in MD-03, 04 and 05.
3. Align reporting selection and exports in MD-08, 09 and 10, then exercise the complete regression set.

All decisions apply. The groups sequence development effort. They do not postpone approval of any item. Keep new prompts conditional, use controlled selections and automatic evidence, and preserve the existing terminology and navigation. The owner approved the functional requirements. Staffing, hosting, production providers and the precise job-specific column lists still need operational configuration.

Source lines quoted below refer to revision 17. Use spec/Implementation-map.csv for revision 18 and acceptance/Decision-tests.csv for the 60 passing automated checks. Original fixtures are in the historical archive.

## MD-01  Independent no-return approval

**F05**   /   M07 M09 M22 M24   /   Head of CS   /   Approved

**Observed in revision 17**  A UK Country Manager requests a no-return replacement for a damaged tap and approves the same request. A different Logistics user dispatches the shipment.

**Exposure**  A costly exception can go through without another person checking the evidence.

**Approved behaviour**  Keep one independent approval for every replacement without return. Resolve both identities to people. The requester cannot approve their own request under another role or session. Route to a different active, eligible Country Manager for the market, Head of CS or Super Admin. Leave the request pending and escalate if nobody is available. Logistics dispatches against the current approved revision only.

**Controls and evidence**  Retain requester, actual reviewer, active role and market, scope version, exception evidence, reason, decision time, referral, dispatch and denied attempts. Recheck the person at submission. Reuse the existing manager queue. Keep ordinary CS requests at one qualifying approval.

**Code references**  `replacements.js:38`  ·  `portal.js:303`  ·  `workflow-access.js:1`

**Historical reproduction**  `new/finance.mjs:45`

### Required acceptance checks

- **MD-01-T01**  UK customer requests a replacement for a damaged tap without returning it. Naveen raises the exception and tries to approve it.  **Expect**  Refuse the self-decision. Pending request, no shipment and recorded refusal.
- **MD-01-T02**  Reopen the request with a different role on the same person.  **Expect**  Still refuse. A different session or role never defeats identity separation.
- **MD-01-T03**  An ordinary executive submits. A different eligible UK manager approves once.  **Expect**  One decision releases the correct scope to Logistics. No second routine approval or invented RMA.
- **MD-01-T04**  A manager raises the exception when no independent approver is available. Try dispatch.  **Expect**  Escalate, retain the queue and deadline and block dispatch. Approve through an independent qualified reviewer and then dispatch once.
- **MD-01-T05**  Two eligible reviewers save different decisions concurrently against the same revision.  **Expect**  One decision takes effect. The other sees a conflict and must review the current state. No duplicate work.

## MD-02  Repeat replacement against one unit

**F08**   /   M04 M05 M06 M07 M09   /   Operations   /   Approved

**Observed in revision 17**  A customer calls and emails about the same damaged unit. Two different tickets can each produce an approved replacement.

**Exposure**  Two parcels can leave the warehouse for one fault. A genuine second failure is also possible.

**Approved behaviour**  Check active reservations and past shipments across all tickets using the verified store, order identity, product line, purchased quantity and unit identifier where available. Show prior dispatch status before submission and approval. A duplicate contact links to existing work. A genuine repeat requires evidence and fresh approval acknowledging the first shipment. Recheck and reserve atomically at dispatch.

**Controls and evidence**  Offer reasons such as defective replacement, lost shipment, incorrect product, different purchased unit, duplicate or other verified exception. Do not assume one SKU identifies one unit. Where ambiguous, hold for review. Save prior shipment ID, quantity, reason, approver, proof and a unique dispatch key. F05 also applies on a no-return repeat.

**Code references**  `portal.js:520`  ·  `replacements.js:48`  ·  `service-identity.js:1`  ·  `operations.js:1`

**Historical reproduction**  `new/finance.mjs:64`

### Required acceptance checks

- **MD-02-T01**  One purchased unit on UK #1001. Log the same defect by call and email on two tickets.  **Expect**  Show the existing request and link the second contact. One actual shipment for the fault even if both tickets were separately approved.
- **MD-02-T02**  A replacement arrives damaged. Select defective replacement and provide proof.  **Expect**  Acknowledge the first shipment and require fresh approval. Link the two dispatches and preserve the first history.
- **MD-02-T03**  Four cartridges purchased. Units one and two have distinct verified faults.  **Expect**  Permit eligible distinct quantities under ordinary checks. Retain evidence of which units were served.
- **MD-02-T04**  Submit two dispatches concurrently for the last eligible unit, then retry the successful one.  **Expect**  At most one reservation and one dispatch for this unit. Retry returns existing reference. Conflict is visible.
- **MD-02-T05**  Repeat with UK and US orders sharing display number 1001, then with #1001 and 1001 in the same UK store.  **Expect**  Separate stores do not block each other. Equivalent references in the same store resolve to the same line.

## MD-03  Late-entry deadlines

**D12**   /   M01 M05 M06 M08 M12 M14   /   CS lead   /   Approved

**Observed in revision 17**  The first question was due at hour 144. When logged at hour 120, the case was already 48 hours past its 72-hour deadline.

**Exposure**  The case is already overdue when entered. A later reminder can hide the missed commitment.

**Approved behaviour**  Base the case deadline on original customer receipt. For unresolved work use the earlier of case deadline and question commitment. Save late tickets even when that effective deadline has passed. Mark overdue immediately, notify and assign an eligible owner. Record a feasible future recovery commitment separately. Keep original misses attributable. A later promise never erases the first miss.

**Controls and evidence**  Preserve receipt, recorded time, original case deadline, question deadline, first miss, owner, recovery promise and actual outcome. Distinguish ticket entry delay, customer wait, resolution delay and follow-up compliance. Keep future-date validation on new promises. The historical 144-hour value was the question due time, not proof of a reminder firing.

**Code references**  `portal.js:233`  ·  `question-editor.js:44`  ·  `questions.js:16`  ·  `operations.js:115`

**Historical reproduction**  `new/desk.mjs:59`

### Required acceptance checks

- **MD-03-T01**  Customer called Monday 10 am IST. Enter at Saturday 10 am. Case due at 72 hours. New question due at hour 144.  **Expect**  Save the case as 48 hours overdue. Flag the owner immediately. Preserve Thursday 10 am as the missed deadline.
- **MD-03-T02**  On time case has a 72-hour due date and a question promised in 12 hours.  **Expect**  Use 12 hours for that commitment. Do not extend it to 72 hours.
- **MD-03-T03**  An overdue owner sets an attainable recovery time tomorrow.  **Expect**  Keep a separate recovery time and missed deadline. Reject a recovery promise in the past without losing the intake.
- **MD-03-T04**  Customer received earlier than entry. Change assignee after the first miss.  **Expect**  New work reaches the successor. First miss, original owner, original instant and event history survive.
- **MD-03-T05**  Compare My work, Follow-ups, Insights and the missed-period CSV before and after eventual completion.  **Expect**  One miss remains attributed to its original period. Current overdue count clears on actual completion. Display lag, wait, lateness and compliance with their own time bases.

## MD-04  Historical communications

**H06**   /   M02 M04 M05 M06 M08 M12   /   CS lead   /   Approved

**Observed in revision 17**  A new ticket accepts a customer reply dated 1999. It could be a typing error or a historical import.

**Exposure**  An incorrect sequence distorts the activity log and the response time used in reports.

**Approved behaviour**  Default manual activity time to now. When an event predates ticket creation, warn and offer Correct date or Record earlier contact. Only the historical path needs a reason. Preserve event time and actual logging time with actor and evidence. Protect existing service deadlines and keep future communications invalid.

**Controls and evidence**  Use reason choices for earlier email, phone, migration, delayed evidence or other verified history. Retain corrections rather than overwriting the sequence. Do not automatically count older evidence as an answer to a later concern. Exclude invalid durations and disclose coverage.

**Code references**  `portal.js:280`  ·  `email-outcomes.js:1`  ·  `operations.js:1`

**Historical reproduction**  `new/handoff.mjs:30`

### Required acceptance checks

- **MD-04-T01**  On a new case enter a reply dated 1 January 1999. Try saving without a reason.  **Expect**  Show the warning. No misleading communication is committed without correction or an explicit historical entry.
- **MD-04-T02**  Correct the mistaken year and use a valid time.  **Expect**  Save one activity with its actual logging timestamp. Ordinary valid entries need no extra reason.
- **MD-04-T03**  Record a genuine Monday reply on a ticket entered Tuesday. Select earlier email and supply the reference.  **Expect**  Retain both dates, reason, source and operator. Original case deadlines remain intact.
- **MD-04-T04**  Enter a future reply or reuse old proof for an unrelated later concern.  **Expect**  Reject the future record. Keep the later concern actionable. No automatic closure.
- **MD-04-T05**  Replay imported communications and review the timeline and timing report.  **Expect**  Preserve external identity, distinguish occurrence from entry, avoid duplicates and exclude nonsensical negative intervals.

## MD-05  Wrong-number callback cancellation

**C04**   /   M01 M03 M06 M08   /   Calling lead   /   Approved

**Observed in revision 17**  A missed US call can be marked Wrong number without a note. The callback disappears.

**Exposure**  An accidental selection can lose a genuine enquiry. Repeated calls to the wrong person also create friction.

**Approved behaviour**  Before cancelling a missed callback as Wrong number, require a structured reason and one confirmation. Offer confirmed wrong number, spam or automated call, invalid number, unrelated enquiry and other verified reason. Distinguish No answer and No further contact. Permit an authorised correction with audit history. Restore exactly one callback if still allowed.

**Controls and evidence**  Keep the disposition reason, who confirmed, event time, previous task, correction actor, original due date and suppression status. Preserve any valid no-contact preference. Avoid a mandatory narrative on ordinary calls. The outcome must be consistent on both the call and follow-up queues.

**Code references**  `cloudtalk-v7.js:132`  ·  `cloudtalk-ui-v7.js:1`  ·  `operations.js:1`

**Historical reproduction**  `new/channel-ui.mjs:39`

### Required acceptance checks

- **MD-05-T01**  Miss a US call and select Wrong number with no reason.  **Expect**  Keep the callback open. Show a reason choice. Cancelling the dialog does not change state.
- **MD-05-T02**  Confirm a supported reason once.  **Expect**  Close only the appropriate callback and disposition obligations. Show the reason in call history.
- **MD-05-T03**  Select No answer on the next eligible callback.  **Expect**  Keep follow-up actionable. Do not falsely classify it as a wrong number.
- **MD-05-T04**  An eligible agent reverses the wrong-number choice twice.  **Expect**  Exactly one callback is active. Retain the original due time or a documented recovery time and correction history.
- **MD-05-T05**  The customer has requested no more contact. Reverse an earlier miscoded wrong-number outcome.  **Expect**  Do not reinstate dialling or a prohibited callback. Preserve the separate no-contact evidence.

## MD-06  English and French injury escalation

**C17**   /   M01 M02 M03 M05 M06 M08 M11 M12 M16   /   Safety lead   /   Approved

**Observed in revision 17**  Three injury descriptions produced no automatic safety alert. The agent can flag the message manually.

**Exposure**  A serious complaint can still escape automatic review if the wording differs from the examples already corrected.

**Approved behaviour**  Use English and French context and injury phrasing, including burns and bleeding. Screen new and subsequent contacts, entered notes and call outcomes wherever safety checks apply. Route likely injuries immediately to an eligible manager with backup. Keep manual flagging visible. Prevent routine closure until a human assessment and documented customer outcome. Automation must never declare a cause, send advice or close a case.

**Controls and evidence**  Save evidence references, language, detected signal, triage status, owner, backup, decision and dated customer outcome. Preserve flagged cases in management reporting. Track safety and quality trends by SKU, country, recurrence, open investigations, review time and corrective outcome. A separate new dashboard layout remains future design work. Protect customer information in the reports.

**Code references**  `ai-assist-v7.js:38`  ·  `email-v7.js:52`  ·  `manual-intake.js:1`  ·  `market-routing.js:1`  ·  `cloudtalk-v7.js:1`

**Historical reproduction**  `new/channel.mjs:27`

### Required acceptance checks

- **MD-06-T01**  Send three separate messages “My child is bleeding after using the tap”, “My son burnt his hand” and “Mon enfant saigne”.  **Expect**  All three create an immediate human review. No automatic advice or ordinary closure. Original messages remain intact.
- **MD-06-T02**  On an ordinary technical enquiry enter “The dispenser indicator burnt out” without an injury report.  **Expect**  Do not automatically classify it as an injury solely on the word burnt. Manual flagging remains available.
- **MD-06-T03**  Submit a serious French report on a paused market and repeat the same provider event.  **Expect**  Escalate immediately with eligible lead and backup. Repeated event has no duplicate work.
- **MD-06-T04**  Add an injury in a later reply after the first question is answered, or in a call note.  **Expect**  Reopen or hold the affected work and stop closure. Other answered questions retain their evidence.
- **MD-06-T05**  After a manager decision try closing without a customer update. Then record an eligible human outcome.  **Expect**  First closure fails. Complete evidence permits closure when other obligations clear. Safety reporting counts the incident without counting duplicates.

## MD-07  Safety and chargeback on one case

**C38**   /   M01 M02 M06 M08 M09 M10   /   Finance and CS   /   Approved

**Observed in revision 17**  One email reports an unsafe product and a bank chargeback. It creates a safety review and classification work. Finance still relies on a manual referral.

**Exposure**  A dispute deadline can pass while the safety investigation is active. A separate refund could create a duplicate credit.

**Approved behaviour**  Keep one ticket with separate urgent Safety and Finance review tasks. Finance confirms the dispute, original payment, amount, actual provider deadline and evidence. A mention initiates verification only. Hold overlapping credits until reconciliation. Allow either team to finish first. Require relevant customer notices and completed obligations before final closure.

**Controls and evidence**  Retain original provider due time, provisional review owner and next check, provider reference, settlement, credits, notices and independent decision history. Do not invent a bank deadline. Reuse the existing dispute when verified. Escalate an unassigned or overdue review. Avoid duplicating intake.

**Code references**  `email-v7.js:52`  ·  `disputes.js:1`  ·  `finance-ledger.js:1`  ·  `replacements.js:1`

**Historical reproduction**  `new/channel.mjs:59`

### Required acceptance checks

- **MD-07-T01**  Send “I opened a chargeback. Is the leaking unit safe to use?”  **Expect**  One ticket. Distinct Safety and Finance tasks, owners and tracked deadlines or deadline verification. No automatic refund.
- **MD-07-T02**  Close Safety first with evidence. Repeat in the reverse order on a fresh case.  **Expect**  The remaining work stays open and blocks closure. Both teams may progress independently.
- **MD-07-T03**  Finance finds no actual dispute after checking the provider.  **Expect**  Record evidence and clear only the applicable hold. No fictitious dispute or automatic release of a refund.
- **MD-07-T04**  Replay the inbound event and an evidence confirmation twice.  **Expect**  No duplicated review for the same event or payment. Original confirmed submission date and deadline remain.
- **MD-07-T05**  An existing £200 bank credit covers a £200 payment. Try issuing another refund on a related ticket.  **Expect**  Block a second credit. Show reconciled payment and customer notice evidence. Release case only after all required outcomes.

## MD-08  AI Insights market selection

**C33**   /   M13 M14   /   Analytics   /   Approved

**Observed in revision 17**  A manager selects France after viewing the UK and downloads before pressing Apply dates. The file still contains the UK results.

**Exposure**  A manager can circulate a report for the wrong country even though the saved data is internally consistent.

**Approved behaviour**  Apply country selection immediately. Disable downloads while the report is refreshing, dates are unapplied, filters are invalid or the refresh failed. Display the applied market and interval beside Download. Bind the screen and exported rows to the same authorised filter snapshot.

**Controls and evidence**  Ignore late responses from superseded requests. Keep explicit error or no-result states. Record applied scope and file row count. On changing permissions re-evaluate the permitted projection under V-01.

**Code references**  `ai-ui-v7.js:72`  ·  `ai-assist-v7.js:1`  ·  `export-access-v7.js:1`

**Historical reproduction**  `new/channel.mjs:47`

### Required acceptance checks

- **MD-08-T01**  Review UK results, choose France and immediately click Download.  **Expect**  The initial UK file cannot be returned. Once updated, the label, chart and file all show France.
- **MD-08-T02**  Switch back rapidly while the older France request is still running.  **Expect**  An old response cannot overwrite the latest UK result.
- **MD-08-T03**  Edit dates without applying, or enter a reversed range.  **Expect**  Block download until a valid, applied date range is available.
- **MD-08-T04**  Simulate a failed refresh and then an empty authorised result.  **Expect**  Show failure or no rows expressly. Never export stale data as the new selection.
- **MD-08-T05**  Inspect one draft copied to a composer without sending and compare the filtered CSV.  **Expect**  One composer use remains distinct from a sent reply. File contents and visible scope agree.

## MD-09  Carry exact dates between reports

**R01**   /   M12 M13 M14   /   Analytics   /   Approved

**Observed in revision 17**  A seven-day ticket ranking ends yesterday. Switching to Questions opens its 30-day default including today.

**Exposure**  Different periods can make the apparent number of issues per ticket misleading.

**Approved behaviour**  Carry exact applied dates, time zone and compatible country, channel, type, product and category filters across linked report views and back. Distinguish direct entry or Reset from a drill-down. Retain independent first-entry defaults. Label partial days, rolling ranking windows and each metric’s time basis.

**Controls and evidence**  Persist explicit from and to values rather than recalculating a relative period. Report in IST. Warn about incompatible filters. Keep original denominators. Avoid treating unrelated creation cohorts as a single population.

**Code references**  `question-insights.js:28`  ·  `category-analytics-ui.js:1`  ·  `category-analytics.js:1`  ·  `question-analytics.js:1`

**Historical reproduction**  `new/analytics.mjs:26`

### Required acceptance checks

- **MD-09-T01**  Open completed days 17–23 December 2026 from ticket rankings and drill to Questions.  **Expect**  17–23 December IST stays applied. Do not revert to 25 November–24 December.
- **MD-09-T02**  Go back with country, product, channel and query type selected.  **Expect**  Carry compatible filters both ways. Clear and disclose incompatible child selections.
- **MD-09-T03**  Open an unrelated report directly and select Reset.  **Expect**  Use that report’s existing default and clearly show its dates. Partial days are identified.
- **MD-09-T04**  Use 100 tickets and 180 qualifying questions on those tickets for the same interval.  **Expect**  Show 1.8 questions per ticket for that cohort. Never use 750 questions from a different period in this calculation.
- **MD-09-T05**  Compare the current and equally long prior period across a midnight boundary and export.  **Expect**  Respect IST inclusive dates and a next-midnight exclusive boundary. Export same scope, unit and time basis.

## MD-10  Exact ticket versus linked questions

**R06**   /   M04 M06 M12 M14   /   Analytics   /   Approved

**Observed in revision 17**  A single enquiry covers two orders. Searching a specific ticket in Questions also returns the linked ticket’s topics.

**Exposure**  An order investigation can mix two orders. Restricting every report to one ticket can hide the broader customer conversation.

**Approved behaviour**  When a complete ticket ID is entered, return that ticket’s questions alone by default. Offer Include linked tickets as a deliberate option. Preserve broader discovery for other search terms. Show the chosen scope in the preview and downloaded file. Filter every linked record by the current authorisation.

**Controls and evidence**  Use stable ticket and contact IDs. Maintain separate distinct ticket, contact and question counts. Make file scope machine-readable. A previous broad search must not silently widen a new exact lookup. Avoid disclosing hidden linked records.

**Code references**  `question-analytics.js:89`  ·  `question-analytics.js:164`  ·  `portal.js:671`

**Historical reproduction**  `new/analytics.mjs:41`

### Required acceptance checks

- **MD-10-T01**  Search for DEMO-1001 in Questions with DEMO-1002 linked to the same call, one question each.  **Expect**  One question for DEMO-1001 by default. The file has the same ID and scope.
- **MD-10-T02**  Select Include linked tickets when permitted for both.  **Expect**  Two questions, two tickets, one contact. Label the expanded scope on screen and in the file.
- **MD-10-T03**  Return to an exact lookup after an expanded search and turn expansion off.  **Expect**  Only the requested ID returns. A prior setting cannot silently widen another exact search.
- **MD-10-T04**  Try broader customer or partial-text search with several authorised matches.  **Expect**  Keep normal discovery. Do not force exact ticket behaviour on unrelated searches.
- **MD-10-T05**  One linked order belongs outside the download grant.  **Expect**  Preview and export respect the authorised scope. No restricted question, ID or customer field is disclosed by the download.

## MD-11  Separate shared access from download rights

**V-01**   /   M04 M06 M09 M12 M13 M14 M17 M22 M24   /   Head of CS and data owner   /   Approved

**Observed in revision 17**  A UK manager exports a US ticket through All Tickets and Exports. Complete JSON remains restricted.

**Exposure**  A team member can copy operational records beyond the market they supervise.

**Approved behaviour**  Preserve the shared customer directory and authorised cross-team ticket visibility. Downloading requires an explicit capability and a permitted market, field and purpose projection. Apply the approved role defaults in Export-policy.csv. Super Admin may explicitly grant wider scope. Keep complete demo JSON restricted to fully authorised Super Admin.

**Controls and evidence**  Apply the same checks to lists that generate files, reports, CSV, JSON, linked rows, download history, job creation and retrieval. Recheck role, revocation and creator on saved links. Log employee, time, dataset, filters, market, allowed fields, outcome and row count. A role with no defined field set cannot export that data. Shared read alone confers no export right.

**Code references**  `portal.js:668`  ·  `export-access-v7.js:3`  ·  `cs-records.js:1`  ·  `workflow-access.js:1`

**Historical reproduction**  `qa/Check-scope.mjs`

### Required acceptance checks

- **MD-11-T01**  As U4 with only UK download rights, open US DEMO-309 from shared work. Try both All Tickets and Exports.  **Expect**  Shared visibility is preserved. No US row is downloaded by either route. UK-only output is labelled and permitted where granted.
- **MD-11-T02**  As CS-only U2 and then a Developer, try ticket CSV, report links and complete JSON.  **Expect**  No operational exports. Developer diagnostics stay synthetic and cannot reveal customer details.
- **MD-11-T03**  Test a UK plus US mixed report as scoped manager, authorised Head of CS and Super Admin.  **Expect**  Each receives only permitted fields and markets. Full JSON remains Super Admin only. Scope and actual row count are visible.
- **MD-11-T04**  Grant a temporary expansion, create a file, revoke it and try a saved or forwarded link.  **Expect**  Only an authorised current grant and the proper creator permit retrieval. Revoke or reject the stale link. Record both outcomes.
- **MD-11-T05**  Test Logistics, Finance and Data Steward projections with unrelated sensitive fields present.  **Expect**  Only explicitly authorised task-specific projections are returned. Excluded columns stay excluded in all formats and nested objects. Missing grants deny the file.

## MD-12  Independent protected customer corrections

**V-02**   /   M04 M06 M07 M09 M15 M22 M23 M24   /   Data owner and Super Admin   /   Approved

**Observed in revision 17**  Super Admin requests and approves the same protected customer email change. The earlier email remains an alias.

**Exposure**  One error can redirect future correspondence and alter matching.

**Approved behaviour**  Require a different eligible reviewer, including when the requester is Super Admin, for customer email, identity-matching phone, Shopify order links and evidence-based merges. Financial or refund identity requires separate Finance verification. Keep routine internal and customer communication notes within existing rights. Confirm evidence and current permissions at save.

**Controls and evidence**  Keep the original effective until approved, with requester, verifier, reason, source, version, before and after values and decision time. A historical email alias must never silently receive a message. Recheck customer matching, prior remedies, conflicts and payment links. Invalidate affected verification after changes. A merge requires an explicit survivor, transfer plan and reversible history. The demo joins histories reversibly and preserves source identifiers.

**Code references**  `portal.js:695`  ·  `portal.js:803`  ·  `cs-records.js:1`  ·  `admin.js:1`

**Historical reproduction**  `functional/Correction-observation.mjs`

### Required acceptance checks

- **MD-12-T01**  Recreate CR-1001 by requesting and approving the same email change as U1, including a role switch.  **Expect**  Deny self-review. The old address remains effective. Rejection, referral and retry are audited.
- **MD-12-T02**  Have a second eligible reviewer verify evidence and approve a current email change. Repeat for an identity phone.  **Expect**  Apply once, preserve previous values securely, recheck identity collisions and send nothing automatically to a historical alias.
- **MD-12-T03**  Change the record after review opens or deactivate the reviewer. Try changing an order with an approved remedy or non-rejected refund.  **Expect**  Refuse stale or ineligible writes and preserve existing remedy and payment links. A valid independently approved order correction invalidates prior verification.
- **MD-12-T04**  Propose a household customer merge and then a financial identity change.  **Expect**  Never merge solely on shared contact. Require evidence, named survivor and independent review. Financial identity requires an independent Finance check with audit and no payment side effect.
- **MD-12-T05**  Save an ordinary note, then attempt to use that route to change protected fields.  **Expect**  Normal note saves need no extra approval. Protected changes still require independent review regardless of entry point.


---

# Role and grant reference

| Internal grant | My permissions label | Super Admin | CS Executive | Country Manager | Head of CS | Logistics | Finance | Data Steward | Developer |
|---|---|---|---|---|---|---|---|---|---|
| read | Read shared customers and tickets | Yes | Yes | Yes | Yes | Yes | Yes | Yes | No |
| work | Create and update tickets | Yes | Yes | Yes | Yes | No | No | No | No |
| assign | Assign and reopen tickets | Yes | Yes | Yes | Yes | No | No | No | No |
| correction | Approve protected corrections | Yes | No | No | No | No | No | Yes | No |
| merge | Merge reviewed customers | Yes | No | No | No | No | No | Yes | No |
| importPreview | Preview history import | Yes | No | No | No | No | No | Yes | No |
| importPublish | Publish reviewed imports | Yes | No | No | No | No | No | Yes | No |
| logistics | Record RMA, receipt and dispatch | Yes | No | No | No | Yes | No | No | No |
| finance | Record refund results | Yes | No | No | No | No | Yes | No | No |
| dispute | Record dispute work | Yes | No | No | No | No | Yes | No | No |
| insights | View Insights | Yes | Yes | Yes | Yes | Yes | Yes | No | No |
| export | Export ticket and activity data | Yes | No | Yes | Yes | No | Yes | No | No |
| masters | Edit master data | Yes | No | No | No | No | No | No | No |
| accounts | Handle invitations and resets | Yes | No | No | No | No | No | No | No |
| users | Create users and assign roles | Yes | No | No | No | No | No | No | No |
| roles | Create and edit custom roles | Yes | No | No | No | No | No | No | No |
| kbRead | Read knowledge articles | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes |
| kbEdit | Create and edit knowledge drafts | Yes | Yes | Yes | Yes | No | No | No | No |
| kbPublish | Publish and archive reviewed knowledge | Yes | No | No | Yes | No | No | No | No |
| aiDraft | Generate and review AI reply drafts | Yes | Yes | Yes | Yes | No | No | No | No |
| aiInsights | View AI activity insights | Yes | No | Yes | Yes | No | No | No | No |
| automationManage | Manage AI demonstration settings | Yes | No | No | No | No | No | No | No |
| developerTools | View limited developer diagnostics | Yes | No | No | No | No | No | No | Yes |
| emailSend | Reply from approved country mailboxes | Yes | Yes | Yes | Yes | No | No | No | No |
| shopifyRead | Read authorised Shopify customer and order context | Yes | Yes | Yes | Yes | Yes | Yes | Yes | No |
| reviewSend | Prepare optional review requests | Yes | Yes | Yes | Yes | No | No | No | No |
| integrationsManage | Manage store and mailbox connections | Yes | No | No | No | No | No | No | No |

---

# File policy

| Role | View scope | Default export scope | Fields and purpose | Complete review JSON |
|---|---|---|---|---|
| CS Executive | Authorised shared queue | No downloads by default | No operational file by default | No |
| Country Manager | Authorised shared queue | Assigned markets | Permitted service and reporting fields in assigned countries only | No |
| Head of CS | Authorised shared queue | All authorised markets | Approved management projections | No |
| Logistics | Relevant shared work | Only explicitly authorised logistics scope | Operational fulfilment fields needed for assigned work only | No |
| Finance | Relevant shared work | Only explicitly authorised financial scope | Approved payment, refund and dispute projections only | No |
| Data Steward | Authorised customer data | Only explicitly approved data tasks | Reviewed data-management projection only | No |
| Developer | Synthetic test environment only | Synthetic only | No operational data. Only synthetic artefacts for authorised development | No |
| Super Admin | All authorised records | Full authorised scope | Authorised projections. May assign wider rights explicitly, with history | Only with full authorised scope |

---

# Phoenix Gravity | 24 development modules

© Owned by RAMA Pure Water Pvt Ltd

V7.4 • revision 18 • 307d0c5d423a • 12 changes approved 29 December 2026 IST • Synthetic data only

Each module contains five specification sections. Preserve the implemented controls in spec/Approved-decisions.md and spec/Export-policy.csv across all affected screens. Use app/dist for current behaviour. The embedded case lists identify original staff scripts. New acceptance tests use MD-xx-Tyy IDs. Paths are relative to the project root. Source names refer to app/dist.

## M01  My work

**Approved controls**  MD-03, MD-05, MD-06, MD-07

Start the shift with one shared view of unfinished cases and personal commitments.

**Route**  `dashboard`  ·  **Access**  read · dashboard

**Code entry points**  `data.js`, `v7-bootstrap.js`, `portal.js`, `operations.js`, `work-handover.js`

**Staff cases**  D13, H01, H02

### M01.01  Entry and inputs

Open My work today. Show team cases, assigned cases, all follow-ups and the next-action list. Each row identifies the ticket owner, current worker and next action. The preview is limited to six matching cases. The full queue must retain its selection.

### M01.02  Actions and decisions

Count active non-test tickets separately from open tasks. My next actions counts tasks owned by this identity across all ticket owners. Overdue counts past deadlines. Pending decisions and rejected actions count the corresponding task steps. Treat reminder badges as time-sensitive.

### M01.03  Outcome and safeguards

Open a matching case or its source task. Viewing does not transfer work. Request takeover, then allow release, refusal or withdrawal. A supervisor override needs an actor and a reason. Keep the original owner and deadlines through handover.

### M01.04  Production implementation

Persist claim version and handover events independently of ticket assignment. Competing accepts must have one winner. Notify both people and refresh affected counters on commit. Enforce operational scope even if the team list is shared.

### M01.05  Acceptance exercise

Check DEMO-104 as Rithika while Brinda is active. Decline and withdraw in separate runs. The original worker retains commitments. After release, the successor sees the unresolved work. Compare each card with the unpaginated queue.

## M02  Email inbox

**Approved controls**  MD-04, MD-06, MD-07

Convert each genuine customer contact into attributable work in its original market.

**Route**  `inbox`  ·  **Access**  read, work, emailSend · inbox

**Code entry points**  `email-v7.js`, `email-outcomes.js`, `email-resolution.js`, `reply-attribution.js`, `v7-ui.js`, `market-routing.js`

**Staff cases**  C01, C02, C05, C06, C10, C11, C13, C14, C15, C16, C17, C32, C38

### M02.01  Entry and inputs

Match the receiving mailbox to its store and sender. Preserve original receipt time, message ID, thread and attachment metadata. Replays must not create extra tickets. Hold conflicting senders and ambiguous threads for review without replacing a verified recipient.

### M02.02  Actions and decisions

On a substantive reply, reopen the necessary work, review the latest message and add a question or explicitly continue an existing one. Link outcomes to individual questions. Read, courtesy, acknowledgement and actual answer have distinct effects. Escalate supported safety signals for human decision.

### M02.03  Outcome and safeguards

Draft manually or with reviewed knowledge. Validate the selected sender, customer, scope and ticket version at confirmation. Mark acknowledgements separately even after edits or restore. Distinguish local queue, acceptance, failure and uncertainty. Preserve alternatives and dated proof.

### M02.04  Production implementation

Ingest through a mailbox-scoped event ledger. Persist the original envelope securely and deduplicate retries. An outbound attempt carries immutable content, selected topics, human sender and optional AI provenance. Reconcile unknown delivery before retrying. Paused markets retain a monitored exception.

### M02.05  Acceptance exercise

Ask about 8 L then 6 L. Acceptance for the first topic cannot settle the second. Restoring a draft keeps acknowledgement status. Replay the accepted event once. For C17 and C38 also run the new injury and parallel Finance checks under MD-06 and MD-07.

## M03  Calls

**Approved controls**  MD-05, MD-06

Let the designated agent handle calls, missed contacts and linked tickets without losing a callback.

**Route**  `calls`  ·  **Access**  read, work, configured caller · calls

**Code entry points**  `cloudtalk-v7.js`, `cloudtalk-ui-v7.js`, `operations.js`

**Staff cases**  C03, C04, C18, C19, C20, C34

### M03.01  Entry and inputs

The CloudTalk Essential simulation starts with one US agent and a planning volume of 50 calls per day. US stays enabled. Additional supported markets require explicit configuration. Show number matches for inbound and outbound calls. Confirm the customer and compatible ticket before linking.

### M03.02  Actions and decisions

Keep agent ringing, customer ringing, conversation, no answer, busy, failed, cancelled, missed and unknown outcomes separate. Reconcile an unknown outcome before continuing. A change of assigned agent must revoke the previous agent and retain open work and deadlines.

### M03.03  Outcome and safeguards

Capture Question answered, Callback required, Continue in ticket, Wrong number, No further contact requested or Cancelled before connection as applicable. Record actual caller evidence. Keep safety concerns open for an eligible manager. Honour no-contact choices on redial. Wrong number requires a reason, confirmation and audited reversal. Distinguish no answer from a no-contact choice. See MD-05.

### M03.04  Production implementation

Use a provider call ID and event ID, normalized number, market, agent, outcome time and linked task IDs. Keep one callback and one disposition obligation for each missed contact. Check service availability before enabling features beyond this simulation. No recording is assumed.

### M03.05  Acceptance exercise

Replay 50 missed calls. Expect 50 distinct calls and 100 initial obligations. Try the wrong customer and an unassigned operator. For a US safety call, deny a UK-only manager and require a qualified review plus dated answer. C04 covers accidental suppression.

## M04  Customers

**Approved controls**  MD-02, MD-04, MD-10, MD-11, MD-12

Find the right person before opening a new case and retain earlier enquiries, orders and complaints.

**Route**  `customers`  ·  **Access**  read, work, correction, importPreview, importPublish, merge · customers

**Code entry points**  `catalog.js`, `cs-records.js`, `shopify-v7.js`, `portal.js`

**Staff cases**  D04, D07, D08, D09

### M04.01  Entry and inputs

Use one shared Phoenix directory. Normalize email and international or local mobile numbers. Show candidate identity and ticket history. Ask the agent to choose when a household shares contact details. A separate person requires explicit confirmation. Do not merge on a contact match.

### M04.02  Actions and decisions

Add a name, at least one usable contact and country. Link tickets, enquiries, complaints and verified order context. Apply MD-12 before protected changes. Keep the old alias as history only. Protect orders with approved remedies and non-rejected refunds. A permitted order correction invalidates earlier Shopify verification.

### M04.03  Outcome and safeguards

Retain the sample import as a demo fixture. In production publish reviewed safe rows, skip local conflicts, hold ambiguous matches and deduplicate external records. Preserve original ticket times. Use the independently reviewed and reversible history link in MD-12.

### M04.04  Production implementation

Stage historic customers, orders and tickets separately. Reconcile imported, held and skipped counts. A production merge needs evidence, named surviving record, independent verification, conflict review, approved link transfers and a recovery plan.

### M04.05  Acceptance exercise

Try +44 with 447700900001, check the existing history and return to intake. Switch between different people on a shared address. No order or draft text may cross the boundary. Replay the import twice and verify one published case and one batch.

## M05  New Query

**Approved controls**  MD-02, MD-03, MD-04, MD-06

Record every question in a contact with minimal entry, including answers given immediately.

**Route**  `new`  ·  **Access**  read, work · new

**Code entry points**  `portal.js`, `manual-intake.js`, `question-editor.js`, `questions.js`, `question-suggestions.js`

**Staff cases**  A18, A19, D01, D02, D03, D05, D06, D12

### M05.01  Entry and inputs

Paste the customer email or mobile first. Check past records and offer the existing case or a new issue. Preserve the same person's draft during history review. On identity change clear the selected order, notes and questions. Reject future receipt times.

### M05.02  Actions and decisions

Use controlled choices for channel, query type, parent, child, optional product and capacity. Require a child where active children exist, or use Needs classification for unresolved categorisation. Limit optional topic text to 500 characters. Inherit the customer country. Enter an optional order reference or select a verified Shopify order. Search by typing a fragment. Capture the customer message and add all other questions, even when answered during the call. Suggestions require agent confirmation.

### M05.03  Outcome and safeguards

A question is Answered or Follow-up. Give open questions owners and deadlines. A manual email answer needs channel, reply time in IST and an identifiable reference, up to 250 characters. One verified reference can cover multiple selected answers. Screen the message and notes for safety.

### M05.04  Production implementation

Write one contact, linked ticket records, individual questions, evidence and tasks atomically. Hold reviewed safety cases open until the decision and actual outcome. Preserve customer receipt separately from entry. Use MD-03 for original deadlines and separate recovery commitments.

### M05.05  Acceptance exercise

Log sizes, models, cartridges and post-treatment on one call. Answer three. Expect one ticket with four questions, one pending answer and blocked closure. Record the final response. For email, omit the reference first, then supply it and verify both selected outcomes.

## M06  All Tickets

**Approved controls**  MD-02, MD-03, MD-04, MD-05, MD-06, MD-07, MD-10, MD-11, MD-12

Give authorised colleagues a shared work record with protected claims and an intelligible history.

**Route**  `tickets`  ·  **Access**  read, work, assign · tickets

**Code entry points**  `portal.js`, `workflow-access.js`, `work-handover.js`, `question-workspace.js`, `replacements.js`

**Staff cases**  D10, D11, D16, H03, H06, H07, Service S11

### M06.01  Entry and inputs

Find by ticket, customer identity, phone, email, order or RMA. Keep shared team access separate from downloads under MD-11. Preserve selected filters and show assigned person, current worker, latest actor and chronological activity. Keep internal notes, customer replies, classification, order links, outcome evidence and service actions distinct.

### M06.02  Actions and decisions

Maintain one contact across linked tickets when orders need separate outcomes. Claim work or take over explicitly. Reassignment changes the ticket owner separately from answer tasks. A takeover preserves unread updates, existing deadlines and original owners in history. Preserve genuine earlier contact evidence under MD-04. Apply exact-ticket scope using MD-10.

### M06.03  Outcome and safeguards

Use Open, In progress, Waiting for customer, Waiting for return, Waiting for finance, Resolved and Closed through guarded transitions. Pending review is system-managed during service approval and information requests. Record the reason. Another closer reviews the prior resolution. Reopening preserves the earlier decision, clears current resolution and creates fresh work.

### M06.04  Production implementation

Lock by record version at every write. Require current classification, answered questions, reviewed contact, complete request evidence and no blocking tasks. Evaluate Finance, dispute, waiver, cancellation, call and email rules together. A review stop-check can outlive the ticket.

### M06.05  Acceptance exercise

Resolve, switch worker and try closing before confirming review. Verify the refusal and later logged acceptance. Add a new customer concern and check the reopened work. Reject future replies. Test both mistaken and genuinely earlier communications under MD-04.

## M07  Ticket Requests

**Approved controls**  MD-01, MD-02, MD-12

Separate customer service authority from staff permissions, warehouse execution and monetary approval.

**Route**  `requests`  ·  **Access**  work to request · designated managers decide · correction for protected changes

**Code entry points**  `portal.js`, `operations.js`, `replacements.js`, `cancellations.js`, `rma-waivers.js`, `service-identity.js`

**Staff cases**  F05, F08, Service S01, Service S02, Service S03, Service S04, Service S05, Service S06, Service S07, Service S08, Service S10, Service S14, Service S15, Service S16, Service S18, Service S19, Service S22, Service S23, Service S24, Service S25

### M07.01  Entry and inputs

Select the service type, order reference and requested lines, quantities, reason, evidence, owner and next date. Replacement records outgoing lines and the path. No-return omits inbound lines and requires an exception reason. Verify scope for a manual order separately from Shopify. Keep protected corrections in their own queue.

### M07.02  Actions and decisions

A Country Manager for the market, Head of CS or Super Admin reviews scope and chooses Approve, Need information or Reject. Save the decision note, next owner and deadline. Re-read request revision, decision snapshot, identity and active authority on final submission. No-return exceptions require an independent approver. Check repeated units against previous shipments before approval.

### M07.03  Outcome and safeguards

Information required routes a task back and needs resubmission. Rejection requires customer communication. Approval creates the exact execution obligations. Revisions retain previous evidence. A rejected revision cannot erase existing return duties or an already executed cancellation.

### M07.04  Production implementation

Persist versioned request lines, consent, decision, actor, scope and notice. Under MD-01, MD-02 and MD-12 enforce independent approval and repeat-shipment rules. Revalidate every action and preserve the separate financial controls.

### M07.05  Acceptance exercise

Use S01–S06 for all replacement paths, partial waiver and both cancellation outcomes. Run rejection, scope and changed-quantity cases S10, S18 and S23. Deny F05 self-approval. If another qualified manager approves, Logistics can dispatch only the eligible quantity.

## M08  Follow-ups

**Approved controls**  MD-03, MD-04, MD-05, MD-06, MD-07

Make each promise individually accountable from creation through completion or escalation.

**Route**  `tasks`  ·  **Access**  read plus the task-specific grant · tasks

**Code entry points**  `operations.js`, `workflow-access.js`, `portal.js`

**Staff cases**  D14, D15, H04, H05

### M08.01  Entry and inputs

Search by task ID or ticket and filter by source, owner and state. Exact IDs rank before partial matches. A missed-period date window comes from Insights. Open the exact source record. A manual follow-up needs a title, eligible owner and valid deadline. Question, call, review, finance and warehouse tasks have their own completion rules.

### M08.02  Actions and decisions

Record owner, due time, reminder, original deadline, reschedules, first miss and completion evidence. Reassignment or a new deadline needs a reason. Keep the original seconds when the visible minute is unchanged. Recalculate the reminder on an actual change.

### M08.03  Outcome and safeguards

An answer completes only its selected obligations. A pending takeover cannot be bypassed with an extra commitment. Do not permit generic completion of protected tasks. A late completion retains the missed deadline in reporting. MD-03 preserves overdue commitments. MD-05 protects callbacks. Track the two independent obligations under MD-07.

### M08.04  Production implementation

Use a durable scheduler and a unique task source, step and occurrence. Record the first miss once, route reminders to the effective owner and preserve customer commitments after reassignments. Restore missed notifications after worker downtime without duplicate alerts.

### M08.05  Acceptance exercise

Open a two-question case. Answer one and verify the other stays pending. Filter to the exact task, reschedule after a miss, then compare both missed-task exports. Check that the original reporting period and all selected filters are recorded.

## M09  Logistics

**Approved controls**  MD-01, MD-02, MD-07, MD-11, MD-12

Keep physical return, fulfilment, money and dispute records independently verifiable.

**Route**  `logistics`  ·  **Access**  logistics, finance, dispute, work and appropriate approval authority · logistics

**Code entry points**  `portal.js`, `finance.js`, `operations.js`, `rma-waivers.js`, `replacements.js`, `cancellations.js`, `service-identity.js`, `finance-ledger.js`, `disputes.js`

**Staff cases**  F01, F02, F03, F04, F06, F07, F09, F10, FIN-Cancellation, FIN-Replacement, FIN-Return, Service S09, Service S12, Service S13, Service S17, Service S20, Service S21

### M09.01  Entry and inputs

Use Returns, Return waivers, Replacements, Refunds and Disputes. RMA is available at every warehouse. Register the approved lines and tracking, enter receipt time in IST, preview the warehouse-local date and retain entry time. Match unidentified parcels before crediting receipt. Carrier delivery alone is insufficient.

### M09.02  Actions and decisions

Record quantity by line and one inspection decision for the cumulative receipt. A partial receipt preserves the missing balance. Request a waiver only for outstanding scope with reason and evidence. Require specific management assent and customer notice. A later physical scan must never overwrite the waiver or be double credited.

### M09.03  Outcome and safeguards

Dispatch against the current approved path. Confirm cancellation stop or create the documented fallback if too late. Check refunds against store, underlying payment, remaining lines, holds, bank credits, chronology, independent authorisation and the selected release route. Maintain dispute deadlines. Check MD-02 again at dispatch, MD-07 before credit and MD-12 for financial identity.

### M09.04  Production implementation

Use atomic reservations for both money and item quantities. Store provider references and reconciliation events. Standard, inspected items only, earlier entitlement and discretionary early refund have distinct evidence. See the service playbook for branches and closure dependencies.

### M09.05  Acceptance exercise

Test a claim of shipment with no warehouse evidence and one partial waiver. Try £399 on both #1001 and 1001 against a verified £162. Refuse both. On separate valid return, cancellation and replacement paths, record £125 once after evidence. Reopen and check history.

## M10  Review requests

**Approved controls**  MD-07

Enable an optional Judge.me invitation after a genuine resolution while respecting opt-outs.

**Route**  `reviews`  ·  **Access**  read, reviewSend · reviews

**Code entry points**  `reviews-v7.js`, `v7-ui.js`, `shopify-v7.js`

**Staff cases**  C09, C29, C30, C31, C36

### M10.01  Entry and inputs

From a resolved or closed, classified case select a store or product target. Check latest reply, outstanding work, market, email, current preferences and unresolved disputes. For product reviews revalidate purchase coverage, eligible fulfilled line and customer identity.

### M10.02  Actions and decisions

Show the refusal reason or allow a local queue entry. Reserve the customer and target to prevent duplicate invites. Recheck on submission. Record submitted, failed or unknown separately. A simulated submission offers no proof of a live invitation or a published customer review.

### M10.03  Outcome and safeguards

Reopening or a new concern holds invitations. Keep cancellation, suppression, provider stop-check, later confirmation and changed preferences as separate events. No new invitation during uncertainty. A historical invitation must not become sendable by restoring consent.

### M10.04  Production implementation

Use one store-scoped adapter per market and a unique target reservation. Persist suppression history, opt-out time and evidence, including ambiguous ordering. Queue only after explicit agent action. The follow-up to confirm a provider stop can remain open after support closure.

### M10.05  Acceptance exercise

Simulate an uncertain provider result, then opt out. Verify one outstanding stop check. Reconcile a later acceptance. The customer remains opted out. Restrict an older order to 60 days of history and confirm product review eligibility is held.

## M11  Knowledge Base

**Approved controls**  MD-06

Give agents reviewed, relevant answers while retaining the exact source for each AI draft.

**Route**  `knowledge`  ·  **Access**  kbRead, kbEdit, kbPublish · knowledge

**Code entry points**  `knowledge-v7.js`, `ai-ui-v7.js`, `ai-assist-v7.js`, `catalog.js`

**Staff cases**  A13, C21, C22, C23, C37

### M11.01  Entry and inputs

Find articles by topic, market and language. Create a draft with title, content, owner, review date and appropriate product and category. Validate the market and reference IDs. Preserve the existing published text while working on a revision.

### M11.02  Actions and decisions

Check the current version before saving or publishing. A qualified publisher reviews and publishes or archives. Expired content is ineligible. A previously available source that becomes stale invalidates affected reply drafts and requires fresh review.

### M11.03  Outcome and safeguards

An archived reference stays on file. Block a title-only save until restoration, reassignment or explicit removal. Require explicit confirmation when intentionally broadening coverage. Protect referenced master records against deletion. Restrict cross-market visibility.

### M11.04  Production implementation

Persist immutable article versions with review expiry, visibility, source text and publisher. Resolve applicable published versions on both generation and send. Keep source history on the old reply. Limit copied text and attachments to what the reviewer can see.

### M11.05  Acceptance exercise

Try a UK-only user on a different store. Edit a scoped article, then archive its category. Verify the product and category IDs remain. Change the approved source before sending a draft. The obsolete draft must fail review.

## M12  Insights

**Approved controls**  MD-03, MD-04, MD-06, MD-09, MD-10, MD-11

Explain volume, complaints, enquiries, customer friction and service performance at the right counting level.

**Route**  `insights`  ·  **Access**  read, insights with separate export permission · insights

**Code entry points**  `category-analytics.js`, `category-analytics-ui.js`, `question-analytics.js`, `question-insights.js`, `portal.js`

**Staff cases**  R01, R03, R04, R05, R07, R08, R09, R10, R11, R13, R14, R15, R16, R17, R19, R20, R22

### M12.01  Entry and inputs

Choose report and market, channel, query type, parent, child, product, search or comparison dates as supported by that report. Show the applied dates and row unit. Use selected cohorts for comparisons and independently labelled rolling rankings.

### M12.02  Actions and decisions

Ticket reports count cases. Questions count recorded questions, including immediate answers. Distinguish tickets, questions and contacts. Topics count distinct tickets in each group. Topic pairs count contacts. Show missing coverage for legacy records without inventing an answer.

### M12.03  Outcome and safeguards

Compare current taxonomy by stable ID and retain labels at time of recording. Clear incompatible child filters after parent moves. Rank top ten complaints and enquiries where supported over 7, 30 and 60 days. Keep search and dates through report changes. Use MD-09 for applied dates across views and MD-10 for exact-ID searches.

### M12.04  Production implementation

Separate ticket creation time, question time, customer receipt, resolution, overdue and first missed commitment. Report applied filters, time basis, eligible denominators and missing data. See Engineering for exact calculations, date boundaries and the approved report scope in MD-09 and MD-10.

### M12.05  Acceptance exercise

Use three question rows with two immediate and one pending. Expect 66.7% immediate and 33.3% pending. Use two orders in one contact to check pair counts. Compare the full filtered CSV against the list. Exercise MD-09 and MD-10 with full and partial periods and linked orders.

## M13  AI insights

**Approved controls**  MD-08, MD-09, MD-11

Separate human actions, draft activity and true outbound outcomes in management reporting.

**Route**  `ai-insights`  ·  **Access**  read, aiInsights and applicable export rights · ai-insights

**Code entry points**  `ai-assist-v7.js`, `ai-ui-v7.js`, `reply-attribution.js`

**Staff cases**  C08, C24, C33

### M13.01  Entry and inputs

Select an authorised store and valid IST dates. Read event counts for generated, approved, rejected, used in reply, handed off and settings changes. Respect role and ticket scope. Exclude test cases. Setting-only activity requires management access.

### M13.02  Actions and decisions

Count each matching recorded event. Use the event timestamp for day boundaries. A handoff is a generated draft carrying the handoff flag. A draft copied into the reply composer is a use event even when no message was sent.

### M13.03  Outcome and safeguards

Inspect draft or reply provenance to identify human authors, reviewers, model provider, article versions and any edits. Never infer customer satisfaction, time savings, delivery or autonomous resolution from composer activity.

### M13.04  Production implementation

Store immutable event IDs, ticket, store, sender or operator, draft version, correlation ID and timestamp. Define a separate accepted-send measure with an evidence join. Apply permissions at query and download time. Apply market changes immediately, bind visible filters to files and disable stale exports under MD-08.

### M13.05  Acceptance exercise

Copy one draft into the composer but leave it unsent. Expect one use and zero outbound attempts. Choose France after UK. Block downloads during refresh. Verify the new file contains only the applied authorised rows.

## M14  Exports

**Approved controls**  MD-03, MD-08, MD-09, MD-10, MD-11

Produce auditable files with the selected scope and make the complete review data available to Super Admin.

**Route**  `exports`  ·  **Access**  read, export and dataset grants · exports

**Code entry points**  `portal.js`, `cs-records.js`, `export-access-v7.js`, `question-analytics.js`

**Staff cases**  R02, R06, R12, R18, R21

### M14.01  Entry and inputs

Choose Tickets, Questions, Customers, Activities, Communications, Service requests, Returns, Return waivers, Refunds, Disputes, Follow-ups or Calls. Export authorised matching rows from every page. Apply MD-11 to rows, columns, all download routes and historical links. Show a no-results message for an empty operational selection.

### M14.02  Actions and decisions

CSV requires stable headers, consistent row width, Unicode, correctly quoted punctuation and protected spreadsheet text. Preserve raw values in JSON. Record actor, time, filename, scope and row count. History links belong to their creator and cannot survive loss of required scope.

### M14.03  Outcome and safeguards

Complete demo JSON requires Super Admin. Include metadata, manifest, relations and 33 projected datasets. Omit test cases and their operational children, credentials, raw payloads, binary attachments, sessions and download links. A review projection cannot restore a production database.

### M14.04  Production implementation

Run exports with immutable request criteria and permissions evaluated again on retrieval. Use an expiring scoped delivery mechanism and server audit. Reconcile expected IDs, relationships, data granularity and counts independently from visible totals.

### M14.05  Acceptance exercise

Try CSV as an executive without export permission. As Super Admin compare ticket, question and activity rows with JSON. Try a leading formula character, comma, newline and accented text. Revoke the grant and retry an old link. Use MD-10 to test exact-only and explicitly linked exports.

## M15  Connections

**Approved controls**  MD-12

Bind each Gmail identity, Shopify store and review account to the correct Phoenix market.

**Route**  `connections`  ·  **Access**  integrationsManage · connections

**Code entry points**  `v7-ui.js`, `onboarding-v7.js`, `onboarding-ui-v7.js`, `v7-config.js`, `shopify-v7.js`, `cloudtalk-v7.js`

**Staff cases**  C27, C28, C35

### M15.01  Entry and inputs

Use three separate Gmail mailboxes for UK, US and France. For each confirm the exact identity, save matching store and history start, exclude spam and trash, run the demonstration checks and give final confirmation. Keep a paused or failed connection out of normal sending.

### M15.02  Actions and decisions

Maintain store-specific Shopify visibility. Validate source domain, country, customer and eligible Phoenix line before linking. Retain last successful verification and history coverage. Restrict mismatches and stale or inaccessible orders. Product reviews and Finance revalidate independently.

### M15.03  Outcome and safeguards

Judge.me has a per-country capability checklist. It does not configure a live account. CloudTalk starts with one US agent. OpenAI or Anthropic setup uses demo presets and a USD planning budget of 1 to 10,000. Test outcomes are simulated. Never request keys in a demo form.

### M15.04  Production implementation

Provision credentials exclusively in the future server environment. Store references to separate secrets, connection version, status, scope, last success and catch-up checkpoint. Require a staged connection test and an authorised change record for each production activation.

### M15.05  Acceptance exercise

Try swapping UK and France routing and confirm refusal. Pause and reconnect each inbox. Test a history restriction. For Shopify order #1001 a global lookup sees three stores. A UK-only lookup sees the UK store. Verify no network delivery or model spend.

## M16  Automation settings

**Approved controls**  MD-06

Allow human-reviewed AI assistance with an immediate pause and no automated service decisions.

**Route**  `automation`  ·  **Access**  automationManage · automation

**Code entry points**  `ai-assist-v7.js`, `ai-ui-v7.js`, `onboarding-v7.js`

**Staff cases**  C07, C12, C25, C26

### M16.01  Entry and inputs

Review the provider preference, operating mode, global pause and knowledge requirement. Only the review workflow is permitted. Keep automatic reply, automatic closure and automatic review invitation switched off. A settings change is a versioned event.

### M16.02  Actions and decisions

Generate only against suitable published content and context. Review the draft, edit or reject it, or hand off to a person. Preserve acknowledgement purpose and selected questions. An approval is distinct from a human decision to send.

### M16.03  Outcome and safeguards

Recheck current provider, settings, source article and ticket when using the draft. Stop on changed content, stale evidence or pause. Keep prior history. A switch needs a new simulated setup check and fresh review. No real provider verification is performed.

### M16.04  Production implementation

Treat customer text as untrusted content. Enforce the tool boundary on the server and send minimal data. Store provider and model references, source versions, original and approved text, reviewer and result. Provide manual reply when generation is unavailable.

### M16.05  Acceptance exercise

Generate, approve, then pause or change the source before use. Refuse outdated approval. Attempt each automatic action and verify settings remain unchanged. Append a signature to a holding reply and confirm it still leaves the question open.

## M17  Developer tools

**Approved controls**  MD-11

Give engineering enough information to diagnose demo configuration without exposing customer records.

**Route**  `developer-tools`  ·  **Access**  developerTools · developer-tools

**Code entry points**  `access-v7.js`, `ai-ui-v7.js`, `portal.js`

**Staff cases**  A01, QA17

### M17.01  Entry and inputs

Select the Developer profile in the test environment. View safe counts and connection state only. Super Admin can also open diagnostics. The developer account can read permitted knowledge and the plan. Operational ticket access is absent by default.

### M17.02  Actions and decisions

Show aggregate system state without customer messages, phone numbers, addresses, private order data, credentials or service controls. Direct navigation, plan shortcuts and search must respect the same permission check.

### M17.03  Outcome and safeguards

Keep diagnostic totals distinct from operational reports. The raw ticket count includes the flagged test ticket DEMO-851. In QA17 a new sample produced 69 diagnostic tickets and 68 operational tickets in the independent fixture.

### M17.04  Production implementation

Expose a separate redacted diagnostics projection with configuration version, health and backlog. Do not grant customer data access from development access. Recheck every operational endpoint if the caller changes role mid-session.

### M17.05  Acceptance exercise

Use QA17 and A01. Confirm counts change after an eligible user adds a synthetic record. Inspect the Developer view for contact values. Try reaching the inbox through the plan and verify refusal. Keep build diagnostics separate from complete JSON.

## M18  Version 7.4 plan

**Approved controls**  Retain baseline behaviour and rerun regression tests.

Explain the boundary between a working simulation, approved development work and operational release.

**Route**  `v7-plan`  ·  **Access**  all demo profiles · v7-plan

**Code entry points**  `v7-ui.js`, `portal.js`

**Staff cases**  A02, QA18

### M18.01  Entry and inputs

Show the version, scope, guidance, connection notice and example agent journey. Describe the V7.4 changes to safety review, customer contact, financial limits, administration and reporting. Keep live integrations explicitly disabled.

### M18.02  Actions and decisions

Use Try email inbox only with existing access. The guide must not create an inbound message, change role, mark a case read or grant additional permissions. Staff with appropriate grants can enter the inbox and start a separate sample action.

### M18.03  Outcome and safeguards

Keep the plan available to a developer for orientation. If a shortcut requires an operational grant, show the access restriction without revealing records. Keep links consistent with the enabled navigation.

### M18.04  Production implementation

Publish a versioned release guide alongside each build. Keep the simulation instructions and sample-data buttons outside production builds. The version number and revision must be traceable to the source manifest.

### M18.05  Acceptance exercise

Use QA18 and A02. Compare a service agent and a developer on the same route. One can open the inbox. The other must remain outside the customer workspace. Verify no additional ticket appears from navigation alone.

## M19  Master data

**Approved controls**  Retain baseline behaviour and rerun regression tests.

Apply controlled values consistently while keeping older records readable and paused markets supervised.

**Route**  `masters`  ·  **Access**  read for reference and masters for changes · masters

**Code entry points**  `data.js`, `v7-bootstrap.js`, `portal.js`, `admin.js`, `catalog.js`, `market-routing.js`

**Staff cases**  A15, A16, A17, A20, A21, A22

### M19.01  Entry and inputs

The nine sections are Categories, Products, Query Channels, Query Types, Query Filters, Customer Outreach, Purchase Stores, Countries and Query Statuses. Query Filters are approved capacities. Customer Outreach has New Customer, Existing Customer and Unknown. Query Statuses are a fixed lifecycle.

### M19.02  Actions and decisions

Select a section, search its entries and add, rename, archive or restore where allowed. Protect linked country names and stable IDs. An archived capacity must leave the free-choice list while a product carrying the fixed value retains it.

### M19.03  Outcome and safeguards

Pausing a market needs a lead, distinct backup and staffed or continuous coverage. Preserve replies on their tickets. Route ordinary contacts to monitored review and urgent ones immediately. A delayed review passes to the backup. Restoration preserves history.

### M19.04  Production implementation

Keep stable IDs, display history, dependency counts and audit deltas. The selected section can persist across demo role changes. Revalidate permissions and clear incompatible cached controls on each identity change. All warehouses have RMA coverage.

### M19.05  Acceptance exercise

Choose a Friday at 17:55 IST for weekday staffing. The remaining 25 staffed minutes end Monday 09:25 unless an earlier deadline applies. Check urgent English and French reports separately. Verify disabled master choices cannot enter new records.

## M20  Category Management

**Approved controls**  Retain baseline behaviour and rerun regression tests.

Maintain searchable parent and child categories without asking CS staff to type new classifications.

**Route**  `category-shortcut`  ·  **Access**  masters · category-shortcut and Master data

**Code entry points**  `catalog.js`, `admin.js`, `portal.js`, `category-analytics.js`

**Staff cases**  A11, QA20

### M20.01  Entry and inputs

Choose the query type and create a main category or select an active main category and create a child. A direct add from a main category must retain that parent. A general child form must require an explicit valid parent. Searchable choices show the full path.

### M20.02  Actions and decisions

Keep established query type fixed on edit. Permit a valid move between compatible main categories. Reject new links to archived parents, nested children and incompatible types. An existing child may retain its archived parent. Names are unique among siblings without regard to case, at most 80 characters and exclude angle brackets. Preserve historic labels. Clear dependent report selections after moving a child.

### M20.03  Outcome and safeguards

Show affected descendants and ticket, question or article dependencies before removal. Block deletion if in use. Offer archival for referenced trees. Confirm deletion of an unused parent with its children. Restore prerequisites before child reuse.

### M20.04  Production implementation

Persist stable category IDs, parent, query type, active state, revision and snapshot history. Validate tree changes in one transaction. Protect referenced nodes even for concurrent article publication or ticket creation. Refresh selection and reporting caches.

### M20.05  Acceptance exercise

Create a temporary parent and two children. Archive the parent and attempt to add a third child. Restore, create the correct path, then test a referenced deletion and a separate unused tree deletion. Compare current and recorded taxonomy after a move.

## M21  Product Management

**Approved controls**  Retain baseline behaviour and rerun regression tests.

Keep an approved Phoenix catalogue for selection, returns, knowledge and analysis.

**Route**  `product-shortcut`  ·  **Access**  masters · product-shortcut and Master data

**Code entry points**  `portal.js`, `catalog.js`, `operations.js`, `admin.js`

**Staff cases**  A12, A14, QA21

### M21.01  Entry and inputs

Create a product with required name up to 100 characters and SKU up to 50. Normalize whitespace and uppercase SKU. Require a unique code, Phoenix brand and a controlled capacity or Not applicable. Agents select from usable products.

### M21.02  Actions and decisions

Edit name or capacity, search, archive or restore. Fixed historic capacities can remain on existing products. Preserve the recorded product details on tickets and question rows. Validate referenced knowledge and service lines before deletion.

### M21.03  Outcome and safeguards

For referenced products keep history and use archival. For unused products require explicit confirmation of deletion. Product availability must be consistent across New Query, article targeting and the service forms. A comparison can reference several products.

### M21.04  Production implementation

Store immutable product identity separately from current SKU, title and capacity. Map external store lines to approved IDs, including brand and eligibility. Keep line-level quantities and verified order information even when a display label changes.

### M21.05  Acceptance exercise

Run QA21 and A12/A14. Try a duplicate SKU in mixed case. Associate an article and attempt deletion. Rename a product and compare current and recorded fields. Delete an unused test product and verify its removal from choices.

## M22  User Management

**Approved controls**  MD-01, MD-11, MD-12

Assign multiple roles and operational scope without silently expanding privileges or orphaning customer work.

**Route**  `users`  ·  **Access**  users, roles, accounts as applicable · users

**Code entry points**  `admin.js`, `access-v7.js`, `workflow-access.js`, `portal.js`

**Staff cases**  A05, A06, A07, A10

### M22.01  Entry and inputs

Use Users, Roles & permissions and Admin activity. Create a named account with unique work email, scope, status and role assignments. Search by person, email, visible role or change. Review effective permissions and the number of people assigned to a role.

### M22.02  Actions and decisions

Create or edit custom roles with explicit grants. Ticket work requires read access. A custom title cannot confer service approval. Delegates stay within their own authority. Keep Super Admin protections and a viable administrator. Developer-only access stays restricted.

### M22.03  Outcome and safeguards

Before removing access, identify and transfer active claims, tasks, market duties and affected work. Preserve original deadlines and attribution. Role changes log grant differences. User edits retain identity, roles and scope with limited history. Use deactivation to retain history.

### M22.04  Production implementation

Add complete before and after values for account changes. Evaluate the current active account, grant union, explicit role identity, market and record state on the server. Invalidate affected sessions and export links. Separate an invitation from activation. Reconcile all people inheriting a changed role. Apply the approved export policy and independent-review constraints to role changes and sessions.

### M22.05  Acceptance exercise

Create work without read and expect an error. Select both and verify the new access. Swap two grants without changing the count and inspect the actual differences. Try a privileged appointment by a delegate and a deactivation with open work.

## M23  User Profile Requests

**Approved controls**  MD-12

Handle legacy password-reset requests without reopening final decisions or leaking credentials.

**Route**  `resets`  ·  **Access**  accounts · resets

**Code entry points**  `admin.js`, `portal.js`

**Staff cases**  A08, A09

### M23.01  Entry and inputs

Open the reset queue. Match the request ID and email to a single current account. Show state, request history and an appropriate review action. An expired request needs a fresh ID. Treat inactive, missing or ambiguous accounts as ineligible.

### M23.02  Actions and decisions

Refuse self-review. Re-evaluate identity and authority at confirmation. Record the reviewer, time, decision and evidence. A completed Verified or Reviewed result remains read-only even if the account is deactivated or restored.

### M23.03  Outcome and safeguards

A fresh request is a separate record. Preserve the earlier outcome and review attempts. The prototype records verification only. It does not deliver an invitation, reset a password or create an authentic login token.

### M23.04  Production implementation

Use a server identity service for issuance, expiry, one-use redemption, revocation and session invalidation. Keep delivery status separate from verification. Never return a password or secret in history, logs or an export.

### M23.05  Acceptance exercise

Run A08 and A09. Finalise a review, change account status and reopen the old request. Confirm read-only history. Retest a new request with an independent authorised person. Verify that self-review leaves a refusal event.

## M24  Profile & Security

**Approved controls**  MD-01, MD-11, MD-12

Explain who is operating the desk and what the current role combination permits.

**Route**  `profile`  ·  **Access**  all demo profiles · profile

**Code entry points**  `portal.js`, `admin.js`, `access-v7.js`

**Staff cases**  A03, A04

### M24.01  Entry and inputs

Show name, work email, assigned roles, IST display zone and operational scope. View my permissions shows effective grants. Request password reset creates a review request. A role switch changes the demonstration identity.

### M24.02  Actions and decisions

Effective permissions combine assigned roles. Service approver status is a separate check. Two ordinary custom roles cannot jointly impersonate a Country Manager. Keep role labels readable on narrow screens.

### M24.03  Outcome and safeguards

Keep private drafts with the original identity and clear customer-bound intake state on changes. Preserve shared ticket history. The demo selector and reset controls are review aids. Refreshing the browser clears local work.

### M24.04  Production implementation

Replace the selector with authenticated identity, session expiry and revocation, step-up for sensitive operations, profile change logging and verified reset handling. Handle concurrent sessions explicitly. Do not expose production role switching.

### M24.05  Acceptance exercise

Use A03 and A04. Compare a combined profile with its component grants. Send one simulated reset to the correct queue. Switch identity with an unfinished reply and verify the other person cannot see it. No email should be sent.


---

# Phoenix Gravity | Engineering specification for Claude Code

© Owned by RAMA Pure Water Pvt Ltd

V7.4 • revision 18 • 307d0c5d423a • 29 December 2026 IST

## 1. Scope and order of authority

Preserve the V7.4 information architecture and operational vocabulary. UK, USA and France are three Phoenix markets sharing one support directory. RAMA domestic activity is excluded. The company name is ownership attribution. The official white desktop logo and blue narrow-screen logo are local PNGs in app/dist/assets. The sidebar shows the owner statement below the active identity. The 700 px breakpoint moves the visible logo into the mobile header.

The static prototype resets when reloaded. The role selector, demo records, connection checks, clocks, service confirmations, simulated providers, export object links and local audit arrays model behaviour. They establish no secure identity, real communication, telephony, AI usage, fulfilment, payment, email delivery or durable history. Revision 18 implements MD-01 through MD-12. The approved baseline is the reference for parity. Do not use observed gaps as permission to ship an unsafe default.

Read CLAUDE.md, spec/Approved-decisions.md and spec/Modules.md together. Navigation.csv under baseline/trace holds revision 17 positions. Use spec/Requirement-map.csv, spec/Implementation-map.csv and evidence/Source-lines.csv for revision 18. Inspect the current controls, guards and handlers. The 12 MD decisions have been approved. Preserve earlier BR controls. Original demo behaviour supplies the starting point only where consistent with these rules.

Each Mxx.01–03 group summarises the required workflows, including approved changes, Mxx.04 is proposed production work, Mxx.05 is an exercise. A reference to every test in a module is a navigation aid. Use the specific cases, observations and additional staging challenges to evaluate individual clauses. Functional parity must include negative results and blocked states. Never mark manual acceptance complete from automation.

## 2. Shared identity and operating model

Use evidence/oversight/Grants.csv for all 27 permissions and evidence/oversight/Menu-evidence.csv to distinguish an absent menu, a visible but refused page and a permitted page. The eight seeded people include two CS agents, two dual-role managers, Super Admin, Logistics, Finance and Developer. The separate eight single-role tests include Data Steward. The country manager Naveen is UK-scoped. Divya combines Head of CS with executive privileges. The Developer role is restricted to the test environment. Test role changes without renaming or role-title inference.

Implement checks in this order for every server request.

1. Resolve the authenticated person and current active account. Load live role assignments. Reject stale, suspended or deactivated accounts independently of cached controls.
2. Evaluate the capability, built-in authority where required, market and warehouse, object relationship, active claim and current lifecycle state. Derive scope on the server. Never trust the scope, amount, decision, user name or permission list from a browser.
3. Distinguish shared team visibility from decision, download and monetary authority. Apply MD-11 and spec/Export-policy.csv to both ticket routes, every other projection, saved links and jobs. Require explicit permission for any extension. Keep shared customer search available to eligible staff.
4. Compare expected version with the current record. Bind approval to record, revision, ordered lines, quantity, payment or order identity and exception reason. In one transaction save the decision, relationship changes, audit evidence and any task or outbox rows. Resolve a repeated idempotency key to the original outcome.
5. Audit consequential denials, including stale or out-of-scope approval. Return the next eligible action and refresh path without exposing another customer's content. Never auto-upgrade an incomplete role. Prevent an access change from leaving work unstaffed.

### Existing authority boundaries

- Executives can investigate and work on shared cases, classify and answer, request service, assign and follow up. Ticket work requires read. A manager role is required for final service decisions. A fabricated role name with all ordinary grants never qualifies.
- The scoped Country Manager, Head of CS and Super Admin may decide cancellations, returns and replacements, including each no-return exception. Keep their service authority separate from Logistics evidence and Finance reconciliation. Head and Super Admin cover markets. Check country on each Country Manager decision.
- Require a different person for monetary approvals, MD-01 no-return exceptions and MD-12 protected changes. Never allow a role switch to bypass this rule. Keep separate Finance verification for financial identity. Do not impose extra approvals on ordinary notes.
- Logistics receives, inspects and dispatches. Finance records financial evidence, payment attempts and dispute updates. Data Steward handles approved data duties where enabled. Developer diagnostics remain aggregated. The actual seeded combinations and denials take precedence over occupational assumptions.
- Protect the last viable administrator and current user's own identity controls. Resolve open assignments before reducing grants. Preserve prior staff IDs in historical activity and replace the demo selector with real sign-in. Preserve role and operator snapshots on actions even after renaming.

## 3. Intake, identity and responses

### Customer and order resolution

One contact can carry many questions. A contact can link different tickets for different orders. A question belongs to exactly one ticket and one contact projection. One question can mention several products. A task belongs to its source and owner independently of the ticket owner. Never split a contact solely because it contains several topics.

Start with normalized email, email aliases or a country-aware phone number. Use a country-aware library and retain both original and canonical values. Show shared candidates for household contacts. Require confirmation of a distinct individual. Switching the selected person invalidates the order, draft, question outcomes, attachments and reply context. Store only personally necessary context. Review candidate merges. A reviewed link combines history reversibly without overwriting original transactions.

Match Shopify within the selected mailbox's market. Treat the same visible order number in another store as a different identity. Restrict eligible lines to Phoenix and match customer, country, store domain and product. Exact search can reveal candidates, never independent verification by order number alone. Persist the verification source and time. Gaps in coverage, revoked access, disagreement or stale evidence require revalidation. Retain a link as historical even when temporarily unusable.

A protected email correction captures the prior address as an alias. Approval for an order change invalidates previous Shopify verification. Existing non-rejected refunds and approved remedies are protected. The correction, service revision and financial reconciliation are independent decisions. New work cannot reuse stale evidence. Follow MD-12 for independent review, safe historical aliases, identity phones, order links, controlled merges and financial verification.

### Channel transitions

- Gmail. Persist envelope receipt under mailbox and external message ID. Resolve thread and sender. Ignore an exact duplicate. Quarantine mismatches. Store an inbound event and either link the contact, create a new case or assign a monitored exception. Preserve the reply-to identity and country. Review the latest inbound and classify each substantive topic as new or continuing. A courtesy response must not invent a question. Reading a concern is insufficient evidence of resolution.
- Manual. Keep customer receipt, entry time, contact channel, classification, optional order number and per-question evidence. A manual email with immediate answers needs proof, even if an agent entered the answers before opening this application. Reuse one reference only for the selected subset of questions from that contact. An outside call or chat is labelled as that channel.
- CloudTalk. Match the configured agent, authorized markets, phone and customer. A call UUID and provider event ID distinguish a repeat notification from a separate call. Keep missed-call disposition and callback obligations distinct. Reassign open work when an agent changes. Stop on no-contact or an unresolved result. Record only outcome evidence and external references. A Call marked answered cannot overrule an unresolved safety hold.
- Knowledge and AI. Content goes through draft, version check, publication, review deadline and archival. Limit generation to current approved articles appropriate to market, language, product and taxonomy. Require explicit broadening when removing restrictions. Validate article revision, current ticket, source message, configuration and approval again at use. Treat an obsolete approval as unusable.
- Outbound. Keep separate human-composed, human-reviewed AI-assisted, customer inbound and outside email of unknown authorship labels. Preserve original content, revisions, selected topic IDs, acknowledgement flag, actor, reviewer, provider reference, provider acceptance time and actual outcome. A signature cannot turn an acknowledgement into an answer. Copying into a composer is a use event. An acknowledgement, queue entry, unknown send or failed attempt is insufficient answer evidence.
- Safety. Supported serious details or notes require an eligible human and designated follow-up. Do not close on manager assessment alone. Record an actual customer response after the decision. Test the counterexample of a harmless dispenser enquiry. The demo missed explicit burn and bleeding phrases. Keep human escalation available. No automated medical advice, payment or case closure is authorised. Implement MD-06 and MD-07 and preserve the existing closures for unrelated contacts.

### Claims and time

Reading shared work is unrestricted within the agreed shared team view. Claiming, accepting a commitment, answering, resolving and closing must re-evaluate the active worker. Refusal and withdrawal keep the original worker. A supervisor intervention records its reason. Handover retains unread messages, existing assignments and deadlines. On competing changes preserve the draft and display the current version before resubmission.

The demo uses IST for screen inputs and day boundaries. Store UTC instants and the source zone. Warehouse-local display and validation must respect the warehouse zone and original receipt occurrence. Manual intake derives the case deadline from customer receipt plus 72 hours and the initial ticket due time from receipt plus 24 hours. Use the earlier applicable commitment, flag overdue intake immediately, preserve actual first miss and assign recovery separately. MD-03 replaces D12 behaviour. Under MD-04 require a reason on verified backdating while preserving both times.

Ordinary archived-market contacts receive 30 staffed minutes, continuously or weekdays 09:00–18:00 IST according to configuration, capped by an applicable earlier open case deadline. Friday 17:55 plus 30 staffed minutes yields Monday 09:25. Urgent supported signals require immediate human review. On expiry alert the distinct backup and preserve initial lead, receipt, notification and acknowledgement history. No assumed holiday calendar.

## 4. Service and financial playbook

### Request and decision cycle

1. The active worker identifies the customer and order, records a reason, selects service and approved products, supplies positive whole quantities and adds supporting references. Save a revisioned request and a decision task. The service state can place the ticket in Pending review.
2. The manager checks market, verified scope, quantities, prior activity and outstanding requests. Submit one of three outcomes with note, next owner and due date. Reject a stale decision token, missing reason, inactive actor or superseded request. No mutation may occur on refusal apart from a permitted audit event. Re-evaluate requester independence and existing replacements across tickets under MD-01 and MD-02.
3. Need information creates a specific information obligation. Respond with evidence and return the request for a fresh decision. Reject records the refusal and customer communication obligation. Approve initiates only the exact approved fulfilment path. A revised request must never erase prior receipts, notices or an executed duty.
4. Match downstream actions to the request and revision. Record tracking, actual warehouse outcome, remedy, customer notice and any refund. Decision, dispatch, delivery, return, refund and closure are separately evidenced. S01–S25 contain reproducible branch examples.

### Replacement and return paths

- S01 • Return first, then replace. Require approval, RMA registration, match, receipt and acceptable inspection or eligible manager waiver. Release only when scope holds are cleared. Dispatch the approved outgoing lines, record tracking, customer outcome and closure.
- S02 • Replace now, return later. Approve an advance replacement and register the required RMA. Permit early dispatch. The customer may confirm delivery before sending back the faulty product. Leave the return task active. Block closure until the inbound side is settled, including inspection of actual receipts.
- S03 • Replace without a return. Omit inbound quantities. Check order, outgoing lines, reason and manager's explicit waiver assent. Bind the exception to the exact request ID, revision and approved scope. Do not create a fictitious return or receipt. Dispatch and customer confirmation remain required.
- S04, S12, S22–S25 • Existing RMA waiver. Choose only unreturned quantities by line. Track reason, evidence, owner, due date, version, approval, information, refusal or withdrawal. Require confirmation by the manager and an identifiable customer update for that waiver. A physical receipt arriving before the decision invalidates the old quantity proposal. Record a late receipt separately while preserving what was originally approved.
- S09, S13, S17 • Every warehouse supports RMA. A customer's shipment claim triggers follow-up for tracking and a warehouse check. Carrier delivery is evidence of transport. Only a matched, accepted physical entry credits a receipt. Unmatched parcel work has its own reference and owner. An implausible arrival needs another eligible reviewer. Retain rejected evidence beside any subsequent correction.
- S05–S06 • Cancellation. Confirm a warehouse stop separately from the external order cancellation. A successful stop requires evidence, customer notice and the applicable refund decision. If dispatched, preserve the failed cancellation and proof. Link a separately approved alternative return covering all original items and quantities. Settle its balance, inspection, remedy, any required credit and customer outcome. Never mark the shipment stopped when it left.
- S10, S16, S19 • Rejected original or revised requests retain the decision. Complete customer notice. A refused revision leaves prior approval obligations in force. A confirmed cancellation and its refund treatment survive a later rejected revision.

### Quantity examples

For each RMA line let E be expected units, R accepted physical receipts and A the sum of applicable approved waiver quantities. Effective waiver equals min(A, max(0, E − R)). Outstanding equals max(0, E − R − effective waiver). Count distinct physical evidence only once. A pending date check or active hold remains blocking at zero units. Inspection applies to the actual cumulative receipt snapshot.

Example with three expected and one received. Waive the missing two after manager approval and notify the customer. Physical received stays one, approved waiver two, effective waiver two and outstanding zero. If a second unit arrives later the recorded approval stays two, physical received becomes two and effective waiver becomes one. Check inspection again. No duplicate release, shipment or refund.

### Finance and chargebacks

- Bind reservations to store and payment, currency and verified purchase source across tickets. Canonicalise harmless order number formatting. #1001 and 1001 in the same store must not reset the available balance. A conflicting verified source holds new payment until reconciled. Similar order numbers in different stores remain independent.
- Standard release requires settled return and inspection or confirmed warehouse stop as applicable. Inspected items only limits payment to evidenced units. Earlier entitlement requires its evidence and independent validation. Discretionary early refund requires explicit evidence and separate approval. A voluntary exception is distinct from a documented entitlement. The application does not decide entitlement automatically.
- Record monetary values in integer minor units. At the individual refund level, total equals goods plus shipping. Paid is the sum of Succeeded attempts. Reserved is Pending plus Outcome unknown. Available equals max(0, total − paid − reserved). Apply this to the shared ledger ceiling across allocations as well. The tighter verified remaining balance, bank credits, line caps, prior allocations, disputed amounts and active holds may reduce the permitted action further.
- Example with verified £150 goods plus £12 shipping. Reject £399 before allocation. A £125 success leaves at most £37. A separate £20 pending against that balance leaves at most £17. An unknown result still reserves its amount. A proved failure releases only that reservation. A previously accounted bank credit must not be deducted twice.
- Validate timestamps from order through authorisation and attempt. Require Finance evidence and another qualified person when the original source cannot supply a verified balance. Enforce separation of persons on approvals, changes and discretionary exceptions even after role changes. During an outage stop new attempts and retain reconciliation of prior references.
- A dispute has a provider reference, linked payment, owner, fixed provider deadline, internal next check and evidence history. Distinguish Evidence pack draft, Evidence actually submitted and Provider confirmed closed. Preserve original submission and deadlines on repeat callbacks. A genuine revision records its own time. Record final credit, settlement and customer notice. An active payment conflict blocks another credit across related cases.
- Implement C38 under MD-07. Automatically create independent linked Safety and Finance reviews. Verify chargeback existence and provider deadline. Keep both visible, prevent duplicate reviews and hold overlapping credits until reconciled.

### Closure predicate and review

Re-evaluate the entire record immediately before resolution and closure. Reject stale or unclaimed work where takeover is required. Require classification, reviewed inbound messages, linked answers, safe outcomes, completed service decisions, no missing quantities or pending date validation, actual inspection, dispatch or cancellation evidence, all required refund and dispute results and customer notices. Confirm no remaining blocking tasks. Return the first actionable blocker and a path to its source. A pending review invitation suppression check may outlive a resolved support case.

Reopen with a new incoming concern or explicit authorised action. Preserve previous resolution evidence and earlier notices, reset the current resolution marker, create new work and hold queued reviews. Do not lose a customer reply arriving between review and save. A different closer must acknowledge the earlier resolution. Completion of normal service needs no extra routine manager approval.

Judge.me review preparation follows support resolution. Check target store or product, verified order where required, fulfilment, eligible line, market, recorded opt-out, unresolved holds and duplicate target before queue and submission. An unknown response requires reconciliation. Opt-out suppresses immediately even when a vendor decision is pending. Record stop confirmation and do not revive an old invitation after a preference change. A future live capability needs store-level verification.


## 5. Reporting specification

Use stable record IDs and current category joins for reporting and keep originally captured text and parent IDs as a separate historical snapshot. Moving a category can restate an older rollup. Label the unclassified bucket and direct parent records. Protect all reports against invalid date ranges, stale dependent filters and accidental export of invisible groups.

### Measurement contracts

1. A ticket cohort includes non-test tickets created within IST calendar dates. Use a half-open range from midnight on From through midnight after To. The previous period immediately precedes the current period and has the same number of days. A missing denominator is unavailable, never a zero performance result.
2. Count complaint and enquiry types by stable query type. Top ten category reports use distinct case records grouped by current main or child ID, count descending, name then ID to break ties. A direct parent item has its own child-level group. For the seven, thirty and sixty completed-day complaint windows, the end is yesterday, independent of a custom cohort.
3. On-time resolution equals valid resolved cases with resolvedAt at or before resolutionDue divided by all valid resolved cases with a deadline, multiplied by 100. Late resolution uses greater than. Exclude invalid time order. Count active overdue cases separately using the current instant and excluding Resolved and Closed. Do not add them to already-late resolutions.
4. Report median hours from creation to resolution over nonnegative valid pairs. For even samples use the mean of the two middle values. Separately compute median customer wait from reliable receipt to resolution and entry lag minutes from reliable receipt to creation. Use the receipt-based SLA population for those two measurements. Show denominators. Timestamp coverage counts valid receipt and creation pairs over cohort size.
5. Questions use question creation time for the selected period. The 7, 30 and 60 day question ranking windows currently include today. Keep this difference visible. MD-09 requires carrying the same explicit interval on drill-down. Never compare unequal intervals as equivalent.
6. Count question rows, distinct ticket IDs and distinct contact IDs separately. Immediate and pending percentages divide respective counts by all question rows. Answered later equals Answered less Immediate. Overdue questions are Follow-up rows past their due time. Questions per contact divides rows by distinct contacts. Keep missing legacy coverage separate.
7. Count distinct tickets per topic or product group. In one contact, two size questions and one model question on a single ticket yield three questions, one ticket, one contact and one size/model pair. Three distinct topics yield three unordered pairs. Multiple product groups can reference one question. Do not sum overlapping subtotals as a grand total.
8. First missed commitment uses the recorded deadline and owner at first miss with complete coverage, including later completions. A supported earlier actual completion can correct a provisional miss with an event. Distinguish currently overdue from ever missed. Scope both drill and CSV to the original source and interval. Keep manual queue filters in the queue export.
9. AI event counts follow local activity time, store and operator access. Count generated, approved, rejected, copied to composer, generation handoffs and setting changes as distinct events. A single draft may produce several event rows. With MD-08 apply the market immediately, disable stale downloads and label the applied scope.
10. Export all filtered rows in deterministic order with stable identifiers, original and current labels, units and time scope. Reconcile the files against source IDs and aggregates, including empty datasets, archived products, reused order numbers, and child reassignment. Verify punctuation, leading formula characters, embedded line breaks, phone prefixes and non-English characters. Test the download bytes independently of the on-screen notification. Implement MD-10 exact-ID matching and the explicit linked-ticket option. Recheck MD-11 on every download.

### Data contract

Use evidence/hosted/Downloads.csv and evidence/hosted/files/support-v7-complete-demo-data.json for revision 18. Review safetyReview and paymentReview in the current ticket projector even when the fixture is empty. The following field examples describe revision 17 only. Use baseline/manual/Datasets.csv for grain and primary owner, baseline/manual/Dictionary.csv for 894 projected or observed keys and baseline/manual/Relations.csv for the 21 links declared in the downloaded file. Rows marked projection are top-level allowlisted keys. The master section wrapper contains name and rows. Rows marked example are fields present in a captured projector output. Recorded types are observed examples. The JSON is a review projection. It excludes several internal fields and is insufficient for restore or for defining required database columns. Consult DEMO_SCHEMAS, DEMO_NESTED_KEYS and the ticket, question and communication projectors in cs-records.js and question-analytics.js, plus the sources of nested structures. Use the original 33-dataset sample for field casing, arrays, missing values and escaping.

Proposed relational constraints for the developer build follow. Add server-generated immutable primary IDs, audit actor, created_at, updated_at and a monotonically increasing version to each mutable aggregate. Persist source timestamps separately. Keep sensitive operational tables separate from diagnostics and event projections.

- Customer has many contacts, aliases, verified identities and tickets. Do not require contact uniqueness across people. Index normalised searchable values and retain confirmation history. An import is unique on source, external identity and source revision.
- Ticket references contact, customer, market, responsible user, worker, current type, category, product and optional store order. Keep contact ID for sibling tickets. Questions reference ticket, category, outcome, product links, optional answer evidence and a task. Preserve repeated topics. Composite evidence links permit one confirmed reply for several answers.
- Mailbox plus external message ID, provider plus call ID and provider plus event ID are durable uniqueness boundaries. Attachments have object key, name, content type, length, scan state and permission scope. Untrusted content never controls workflow. Deduplicate events before updating work.
- Service request revisions bind inward and outward lines. Each RMA line and receipt line references approved scope. Waiver lines target outstanding items. Dispatch lines point to the approved revision. Store check, reversal, notice and inspection as append-only events with references, quantities and actual times.
- Payments key by merchant account, payment and currency. Ledger entries distinguish reservation, success, release, reversal and bank credit. A payment attempt has an immutable idempotency key and external reference. Use transactions and row versions before allocations. Preserve dispute evidence, time, provider claim and linked customer communication.
- Tasks point to a typed source, step, occurrence, owner, backup as applicable, original and current due dates, completion evidence, first miss and history. Prevent duplicate outstanding work for the same occurrence. Never deduplicate unrelated waivers or distinct promise dates by ticket ID alone.
- User-role and role-grant are separate many-to-many relationships with valid periods. Preserve former roles for audit. Access changes must invalidate sessions, job authorisations and previously generated file links according to policy. An audit row stores action, relation IDs, immutable event ID, actor, reason, version, time, correlation, prior and resulting safe fields.
- Knowledge articles and versions, draft revisions, approvals and reply attribution have immutable linkage. Review reservations and suppression history are keyed to customer, store and target. Link attempts to original requests. Separate display configuration, credential references, provider state and audit events.

## 6. Proposed implementation interfaces

spec/Operations.csv lists proposed application interfaces, write guards, response evidence and recovery behaviour. These paths are design suggestions for staging. They are not deployed endpoints. Use a versioned application API and one independently testable domain service per aggregate. A modular application, relational store, durable job queue, separate background workers, object storage and protected secrets are a practical starting point. Select hosting and retention after operational review.

Reads must enforce object and field scope before returning rows. Include applied filters, unit, total and cursor for lists, with deterministic ordering. Writes require request ID, authenticated actor, idempotency key for effectful work, expected record version and source references. Return updated resource ID, version, visible status, next task and audit reference. A successful write commits exactly once. A stale write returns a conflict without side effects. A blocked write returns a stable reason and permissible next step. Use access denial without sensitive payload for an unauthorised call. Never convert an unknown provider result to success or retry a monetary attempt blindly.

Example case and values for staging

    POST /v1/contacts
    Idempotency-Key: phone-us-sample-41
    {"customerId":"DEMO-C1","market":"us","channel":"Call",
     "receivedAt":"2026-12-28T09:30:00+05:30",
     "questions":[{"categoryId":"SIZE","outcome":"Answered"},
                  {"categoryId":"MODELS","outcome":"Answered"},
                  {"categoryId":"CARTRIDGE","outcome":"Answered"},
                  {"categoryId":"POST","outcome":"Follow-up","ownerId":"AGENT-1",
                   "dueAt":"2026-12-29T09:30:00+05:30"}]}

The illustrative identifiers are fixture aliases. Resolve them to real staging IDs before execution. Expected response contains one contact, one ticket, four linked questions, three immediate answers, one open answer obligation and audit references. Duplicate transport with the same key returns the same IDs. Changed body with the same key must fail. Attempt to close returns a blocker for POST. A recorded answer and the remaining checks permit resolution.

### Integration boundaries

- UK • support@phoenixwaterfilters.co.uk • phoenixwaterfilters.co.uk • GBP • English.
- USA • hello@phoenixwaterfilters.com • phoenixwaterfilters.com • USD • English.
- France • soutien@phoenixwaterfilters.fr • phoenixwaterfilters.fr • EUR • French.
- These are demo configuration values in v7-config.js. Confirm mailbox owner, store identity, production admin domain and provider accounts independently before connecting. Never infer a separate rest-of-Europe mailbox, Shopify store or market permission. Additional Europe coverage requires market mapping. Domestic RAMA remains excluded.
- Gmail only. Obtain each mailbox owner's authorisation separately. Store a per-mailbox sync cursor and retry state. Deduplicate replay, handle a missing cursor with bounded catch-up and reconcile sent references before retry. Test paused access, revoked consent, bounces, quarantine, routing and recovery in dedicated test inboxes.
- Shopify. Plan a separate authorised installation or connection for each store, with the minimum order and customer access approved for support. Ingest relevant changes and reconcile with read-only refresh before critical actions. Map verified store, order, customer, payment and eligible line IDs. Never initiate refunds from a read-only link.
- Judge.me. Validate store and product invitation capabilities, installation rights, existing Shopify automations, duplicate prevention, suppression and stop semantics in each store. Keep local changes pending until the provider confirms. If a required action is unavailable, route it to a named manual queue with a deadline.
- CloudTalk. Validate account entitlement and allowed markets with an isolated test number. Map the actual provider agent and webhooks. Bound the initial pilot to one US agent. Check busy, dropped, repeated and out-of-order events, no-contact and fallback. Confirm applicable number, recording and retention policies before enabling any storage.
- OpenAI or Anthropic. Keep named server-side credentials in protected storage. Use synthetic test mode and a model allowlist, budget controls, access restrictions, audit and a pause switch. Restrict to draft generation. Do not allow proposed answer text or retrieved content to execute actions. Recheck safety and source validity before human sending. Provider testing and cost remain unverified.

## 7. Production acceptance plan

1. Establish the baseline. Capture build ID, fixture IDs, grants, screens, export fields and agreed exceptions. Prove the twelve approved changes against the 60 decision tests. Require sign-off for irreversible operations and unresolved access boundaries. Prototype-only buttons must be absent in production.
2. Build identity, scoped reads, role controls, audit and migrations first. Validate account removal, session timeout, account recovery and role revocation using distinct real test sessions. Restore a backup into a segregated environment and reconcile all key counts, histories and access before moving on.
3. Deliver customer intake, linked orders, questions, activity and task clocks. Migrate in batches with conflict queues and reversible cutovers. Reconcile imported, rejected, duplicated and pending records and retain original dates. Match search behaviour on email, phone, order, ticket, category and RMA.
4. Deliver service approvals, receipt, waiver, cancellation, finance and disputes. Simulate two operators saving the same decision, two attempts against one balance, a callback crossing a timeout and a warehouse receipt racing a waiver decision. Require one effective action and complete evidence for each rejected duplicate.
5. Add providers individually in staged test accounts. Keep real credentials and production data out of this bundle. Exercise duplicates, missing callbacks, rate limits, stale consent, retries, redelivery, outage and reconciliation. Simulate queue delay, worker restart and failed provider response after acceptance. Recover pending work without duplicate customer contact.
6. Verify reporting against controlled fixtures. Count actual exported bytes, headers, values, units, access, suppressed or empty rows and re-download rights. Run keyboard, screen-reader, mobile-width, localization and print checks. Test cold and warm starts, mixed cached assets, stale tabs after deployment and rollback. The historical first-load failure remains an open regression check.
7. Instrument queue backlog, mailbox delay, open work past deadline, unclassified volume, duplicate suppression, uncertain financial amounts, failed exports and evidence gaps. Size against measured ticket volumes and peak concurrency. Establish service targets, alert ownership, recovery time and data-loss objectives with operations before load acceptance. The demo load cases do not size production infrastructure.
8. Use acceptance/Staff-UAT.csv in a clean copy. For each case record tester, role, build, expected versus observed result, evidence and defects. Exercise keyboard and phone workflows with actual Indian service staff. Include CS, warehouse, country manager, Head of CS, Finance, data stewardship, Super Admin and engineering. Resolve blocking gaps and rerun affected flows before sign-off. Test cutover rollback before production.
9. Release decision requires agreed business controls, server tests, restored data, migration reconciliation, live-readiness review, accessible interface, support runbook, incident owner, redacted logs, provider configuration review and named staff signatures. Keep real sending, telephony, payments, AI, review and production switches off until those checks pass.

## 8. Known differences and evidence boundaries

Use spec/Approved-decisions.md for the latest MD controls and spec/Retained-rules.md for the earlier BR controls. Prior tests, known gaps and line evidence describe the original snapshot only. Review acceptance/Decision-tests.csv, acceptance/Staff-UAT.csv and baseline/ before release. The original report and observation probes are preserved inside archive/.


---

# Proposed staging interfaces

| Module | Proposed interface for staging | Input | Guard | Return or side effect | Exception or recovery | Associated decision IDs |
|---|---|---|---|---|---|---|
| M01 | GET /v1/work | identity, scope and selected queue | read, effective work filters | team totals, task totals and preview | refresh both counts on task or claim change | MD-03 MD-05 MD-06 MD-07 |
| M01 | POST /v1/tickets/{id}/handovers | reason, target, decision, claim version | active worker, intended successor or documented override | worker transition and immutable notices | reject concurrent accepts, preserve deadlines | MD-03 MD-05 MD-06 MD-07 |
| M02 | POST /v1/events/gmail | mailbox, event, thread, message, sender | verified intake and mailbox identity • Screen new and later messages. Separate safety and chargeback work. | contact and ticket or exception | deduplicate and resume from cursor | MD-04 MD-06 MD-07 |
| M02 | POST /v1/messages/{id}/topics | new question or continuation per topic, evidence | latest message linked to an editable ticket | question links or classification obligation | reject stale topic list | MD-04 MD-06 MD-07 |
| M02 | POST /v1/tickets/{id}/replies | mailbox, recipient, intent, draft, answers | work, emailSend, sender and versions | one outbound attempt with human attribution | unknown result reserves the attempt | MD-04 MD-06 MD-07 |
| M03 | POST /v1/calls | phone, store, agent and optional ticket | authorised caller, opt-out and identity | call ID and initial event | reuse key and refuse redial under hold | MD-05 MD-06 |
| M03 | POST /v1/events/calls | call ID, event ID, direction, time, outcome | authenticated provider and supported market | call state, missed or safety tasks | reorder events without duplicate work | MD-05 MD-06 |
| M03 | POST /v1/calls/{id}/disposition | choice, evidence and next outcome | configured caller and valid state • Confirm structured reason before suppression. Audit reversal and prevent duplicate callback. | ticket, suppression or task link | reject mismatched person, wrong state or old agent | MD-05 MD-06 |
| M04 | GET /v1/customers/matches | email, phone, order, store | read, minimum fields | candidates and history links | ambiguity requires selection, no silent merge | MD-02 MD-04 MD-10 MD-11 MD-12 |
| M04 | POST /v1/customers | name, contact, country, shared contact confirmation | work and duplicate review | customer and audit | recheck candidate match transactionally | MD-02 MD-04 MD-10 MD-11 MD-12 |
| M04 | POST /v1/imports/{id}/publish | staged manifest, selected rows, review | importPublish and verified batch | created, skipped, held and failed totals | replay using source IDs and retained mapping | MD-02 MD-04 MD-10 MD-11 MD-12 |
| M04 | POST /v1/customers/{id}/corrections | field, reason, evidence, base version | work and customer confirmation • Store evidence and effective prior values pending independent decision. | pending protected change | freeze identity change until decision | MD-02 MD-04 MD-10 MD-11 MD-12 |
| M05 | POST /v1/contacts | customer, channel, receipt, questions, evidence | work, claim, valid selections and times • Use customer receipt and preserve overdue entry. Triage safety. | contact, tickets, answers, follow-ups | atomic insert or field-level rejection | MD-02 MD-03 MD-04 MD-06 |
| M06 | GET /v1/tickets | search, filters, sort and cursor | read with approved projection | matches, total and current worker | no ownership mutation on read | MD-02 MD-03 MD-04 MD-05 MD-06 MD-07 MD-10 MD-11 MD-12 |
| M06 | POST /v1/tickets/{id}/activity | note, inbound or outside outcome, timestamp | work and current worker • Keep occurrence and recording times. Require a reason for historical entries. | append-only event and affected tasks | allow explicit exception review for bad dates | MD-02 MD-03 MD-04 MD-05 MD-06 MD-07 MD-10 MD-11 MD-12 |
| M06 | POST /v1/tickets/{id}/state | status, reason, confirmation, version | claim, service, contact and payment checks | updated state with audit | return source-specific blocker on failure | MD-02 MD-03 MD-04 MD-05 MD-06 MD-07 MD-10 MD-11 MD-12 |
| M06 | POST /v1/tickets/{id}/assignment | owner, reason, expected version | assign and eligible new owner | new owner and audit, tasks preserved | conflict reopens current assignment | MD-02 MD-03 MD-04 MD-05 MD-06 MD-07 MD-10 MD-11 MD-12 |
| M07 | POST /v1/service-requests | order, type, lines, path, evidence | current worker and verified scope • Detect existing replacement scopes on all tickets. | request revision plus decision task | reuse avoids duplicate request | MD-01 MD-02 MD-12 |
| M07 | POST /v1/service-requests/{id}/decisions | decision token, reason, owner, deadline | designated authority, current revision • Independent no-return reviewer. Fresh repeat exception approval. | approved, information or refusal obligations | reject stale scope and repeat decisions | MD-01 MD-02 MD-12 |
| M07 | POST /v1/corrections/{id}/decisions | choice, reason and expected version | correction grant and pending decision • Deny self-review. Recheck grants and stale evidence. Financial identity needs Finance. | email alias or invalidated order link | apply agreed independent reviewer rule before launch | MD-01 MD-02 MD-12 |
| M08 | POST /v1/tasks/{id}/changes | owner, due time, reason, task version | source privileges and eligible successor | reminder update and assignment history | retain original first miss and prior owner | MD-03 MD-04 MD-05 MD-06 MD-07 |
| M08 | POST /v1/questions/{id}/outcomes | answer evidence, source, time | worker and matching contact | one question and its own task settled | do not close any other question implicitly | MD-03 MD-04 MD-05 MD-06 MD-07 |
| M09 | POST /v1/returns | approved request revision, RMA, warehouse | logistics, available line balances | linked return and tracking obligations | reject duplicate or overlapping quantities | MD-01 MD-02 MD-07 MD-11 MD-12 |
| M09 | POST /v1/returns/{id}/receipts | line totals, inspection, arrival, evidence | logistics, date, quantity, prior snapshot | immutable receipt or date-check hold | late arrival rechecks inspection and remaining waiver | MD-01 MD-02 MD-07 MD-11 MD-12 |
| M09 | POST /v1/waivers/{id}/decisions | RMA, outstanding lines, version, assent | eligible manager and fresh quantities | scope-bound waiver plus notice obligation | reject stale approval and require review | MD-01 MD-02 MD-07 MD-11 MD-12 |
| M09 | POST /v1/shipments | request revision, tracking, approved lines | logistics and path eligibility • Lock the relevant line, quantity and prior shipment references. Recheck duplicate scope. | one shipment and confirmation task | reconcile prior dispatch before another | MD-01 MD-02 MD-07 MD-11 MD-12 |
| M09 | POST /v1/cancellations/{id}/execution | stop, external evidence or alternative | logistics and scope match | confirmed stop or linked fallback return obligation | prevent contradictory states and preserve original | MD-01 MD-02 MD-07 MD-11 MD-12 |
| M09 | POST /v1/refund-requests | payment, proof, goods, shipping, currency, route | verified source and line limits | pending amount and review task | block conflicts and unavailable balance | MD-01 MD-02 MD-07 MD-11 MD-12 |
| M09 | POST /v1/refund-requests/{id}/decisions | evidence, reviewer, independent decision | eligible different person, balance and version | approved amount or follow-up | stale approval refused, no funds released | MD-01 MD-02 MD-07 MD-11 MD-12 |
| M09 | POST /v1/payment-attempts | authorisation, amount, payment key | finance, warehouse, dispute and balance checks • Hold an overlapping credit during dispute verification. | ledger reservation and result history | unknown remains reserved until reconciled | MD-01 MD-02 MD-07 MD-11 MD-12 |
| M09 | POST /v1/disputes/{id}/events | reference, deadline, proof, credit and time | dispute, verified payment, current state • Link the Finance task to Safety if applicable and deduplicate by provider event. | draft, submission, revision or closure | deduplicate callbacks and require customer notice | MD-01 MD-02 MD-07 MD-11 MD-12 |
| M10 | POST /v1/reviews | ticket, type, target, store, version | reviewSend and current eligibility | local reservation and history | hold on reopening, suppression or uncertainty | MD-07 |
| M10 | POST /v1/review-preferences | customer, store, preference and time | authorised actor or verified provider | immediate suppression, stop-check if needed | new consent never revives stale request | MD-07 |
| M11 | POST /v1/articles/{id}/versions | text, scope, owner, review date | kbEdit and explicit scope change | draft revision | reject stale writes and expired references | MD-06 |
| M11 | POST /v1/articles/{id}/publication | version and publish or archive | kbPublish, current references | new published snapshot or archive | invalidate incompatible drafts | MD-06 |
| M12 | GET /v1/insights | grain, filters, range, comparison | insights, scope, coherent dates • Carry explicit report period, grain, filters and linked-ticket choice. | counts, denominators, coverage and filters | invalid filters block export | MD-03 MD-04 MD-06 MD-09 MD-10 MD-11 |
| M13 | GET /v1/ai/events | applied store and dates | aiInsights, record and configuration scope • Bind results to a current applied snapshot. Ignore late stale responses. | event totals and provenance | expose applied range alongside export | MD-08 MD-09 MD-11 |
| M14 | POST /v1/exports | dataset, scope, selection and format | export and field rules, Super Admin for full JSON • Exact ID by default. Apply decision scope to all fields, routes and saved links. | audited job and expiring retrieval | revalidate on retrieval, suppress empty output | MD-03 MD-08 MD-09 MD-10 MD-11 |
| M15 | POST /v1/connections/{id}/check | market, identity, version and secret reference | integrationsManage, matched account | staged result with no activation | pause on mismatch or revocation | MD-12 |
| M16 | POST /v1/ai/drafts | ticket, message, sources, policy | aiDraft and review-only mode | draft or human handoff | no reply, service or money side effects | MD-06 |
| M16 | POST /v1/automation/settings | mode, pause, provider and version | automationManage and fixed safety flags | new configuration and actor event | reject autonomous send, closure and reviews | MD-06 |
| M17 | GET /v1/diagnostics | test-environment identity | developerTools, redacted projection | aggregate counts and health | no customer fields or provider mutations | MD-11 |
| M18 | GET /v1/release-guide | release ID and allowed navigation | signed-in audience | versioned help | shortcuts independently retrieve permissions |  |
| M19 | POST /v1/catalog/{section} | lookup ID, display name, active state | masters, protected references | revisioned lookup and affected filters | deny status edits and unstaffed market pause |  |
| M20 | POST /v1/categories | query type, parent, name, action | masters, active compatible tree | catalogue delta and dependency counts | recheck usage atomically on delete |  |
| M21 | POST /v1/products | name, SKU, capacity, brand, action | masters and unique code | product revision | preserve referenced historical product |  |
| M22 | POST /v1/users/{id}/access | roles, scope, state, reason, version | users, delegated authority and open-work check • Invalidate old grants and download links, audit changes. | account event and session revocation | refuse privilege escalation or orphaned work | MD-01 MD-11 MD-12 |
| M22 | POST /v1/roles | grant list and role version | roles, explicit dependencies | effective grant delta for affected users | check inherited loss before commit | MD-01 MD-11 MD-12 |
| M23 | POST /v1/reset-reviews/{id}/decisions | request identity, review and proof | accounts, valid target, other reviewer | immutable review result | expired request needs new ID | MD-12 |
| M24 | GET /v1/me | authenticated identity | current session | profile and effective capabilities | no role-selector override | MD-01 MD-11 MD-12 |
| M24 | POST /v1/me/reset-requests | current account and contact verification | active identity and request controls | new request ID with neutral feedback | no reset credential in payload | MD-01 MD-11 MD-12 |

---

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


---

# Acceptance procedure

Copy these CSVs to a staff working folder. Use UTF-8 and import identifiers as text. Assign module reviewers with Module-checklist.csv. Find the module's primary scenarios in Staff-UAT.csv and the applicable MD tests in Decision-tests.csv. Use current demo evidence as a reference, then repeat in isolated staging with real role provisioning and test provider accounts before launch.

1. Record build, tester, market, starting user, input IDs and time. Reset the demo between unrelated scenarios. Keep the current session open when changing demo roles within a scenario.
2. Perform each action and the specified refusal or recovery. Verify the owner, audit time, event order, amount, customer communication and remaining tasks. For downloads compare the saved file with the applied scope and preserve its checksum.
3. Record Pass, Fail or Blocked in the staff column, plus date and evidence. Log issue, impact, role and reproducible steps for every exception. Recheck the correction on a fresh build and obtain independent operational sign-off.
4. Record a module decision only after its assigned scenarios and related decision checks are complete. Finance, Safety and access-control failures block production. Exercise concurrent actions and server-side refusal separately.

The 147 records are simulated primary scenarios with additional challenges for people to investigate. A simulated pass covers the implemented assertions, not every future staging exercise. A requirement section is a design reference, not an additional passing test. Historical observations are kept for audit. Some cases have supporting evidence outside the original runner, including C01, C04, C33, C38, A18–A22 and F09. See Verification.md.
