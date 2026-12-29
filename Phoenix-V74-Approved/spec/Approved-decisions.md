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
