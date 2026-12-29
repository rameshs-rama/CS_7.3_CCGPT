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
