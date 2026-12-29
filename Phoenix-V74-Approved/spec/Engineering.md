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
