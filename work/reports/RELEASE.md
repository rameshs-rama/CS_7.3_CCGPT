# Release recommendations: Phoenix V7.4 local build

Build: V7.4 revision 18, reference `307d0c5d423a`, branch `claude/upbeat-bohr-3k1geq`. 30 December 2026.
Evidence: [`UAT.md`](UAT.md), [`TRACEABILITY.csv`](TRACEABILITY.csv), [`PROGRESS.md`](PROGRESS.md).

| Use | Recommendation | Condition |
|---|---|---|
| **Developer review** | **GO** | Runs on one computer with synthetic records. See [`../README.md`](../README.md) |
| **Staff UAT** | **GO, once someone has reviewed the code and named the testers** | On an isolated staging computer or this local build, with synthetic records only. Testers should know the three rules below, because the approved demo behaves differently |
| **Production** | **NO-GO** | Nothing below has been done, and nobody has signed |

No staff member has tested or signed this build. The sign-off columns are blank on purpose.

## Three rules the owner changed

The owner decided these on 30 December 2026. The approved demo allows all three, so this build now differs from it on purpose. The server enforces them.

| No. | Rule now | What staff see |
|---|---|---|
| 1 | Nobody decides a waiver of a whole return that they asked for, under any account. Two halves asked for apart count as a whole | The form offers only other managers. A refused attempt is kept in the waiver's history |
| 2 | No more units go out than were bought, with or without a return. All products and all requests on the order count together | A larger quantity is refused with the reason, at submission, approval and dispatch |
| 3 | When two customers' refunds on one order number record different original payments, the later one is held: no approval, no payment, no bank credit | Finance gets the follow-up, sees both refunds, and corrects the wrong amount. A different manager approves the correction |

How the details were settled. Please say if any should be different:

- **Rule 1.** Part of a return can still be waived and decided by the same manager, if something has arrived or is still due. If every manager of a market has asked for a part, nobody there can decide the last part until another manager is available or the item arrives. A manager whose own request was rejected may still decide a colleague's new request.
- **Rule 2, without a return.** The ticket's product and every other purchased product in the request count, each with its own quantity bought. A product that is not on the order uses their spare units. Without a verified order, one unit goes out over all requests without a return on that order; staff verify the Shopify order to send more. A lost, defective or wrong item can still be sent again with evidence. If another customer used the same order number, a manager must check whose order it is. A unit sent before the order was verified counts against the purchase.
- **Rule 2, with a return expected.** Without a verified order, no more goes out than comes back. A repeat, such as a lost or defective replacement, sends no more than comes back with it. Several parts for one returned unit count as several units, so they are refused unless as many units were bought.
- **Rule 3.** Only the amounts are compared, not the currency. If a bank credit was already recorded against the wrong amount, that amount cannot be corrected here, as before.
- Approvals stored before the rules are checked again at dispatch and payment. One of them can then need a fresh request. This build holds no real records, so none exist today.

Smaller points kept as in the demo, to confirm or change:

- A replacement without a return that sends only a product other than the ticket's own is limited by the quantity bought of the ticket's product, even when more of the other was bought. Asking from a ticket for that product works.
- When two units went out in one shipment and one of them was replaced again, the other cannot be replaced again on its own.
- A manager who answers "Need information" may then approve the same request.
- The person who first asked for a refund may approve a colleague's revision of it.
- "No. 1001", "Order 1001" and "1001." count as different from order 1001.
- After two customers are merged, a duplicate contact is refused without showing the existing request, and a store order recorded for the merged-away customer cannot be linked to the other one's ticket.
- A person who guesses a customer's exact stored refund reference gets a different message from a wrong guess.
- The person working a ticket may add a customer question while a takeover is waiting.
- A reply can be queued while its mailbox is paused, and an order can be linked by someone who is not working the ticket.
- Two accounts of the same person cannot review each other's profile requests once they are marked as one person, but no screen can set that mark, as in the demo. Someone must be able to set it before this rule helps in real use.
- Logistics and Data Steward have no export permission in the supplied roles, so they cannot download anything until it is granted.
- When a customer has written again about safety, resolving is refused with "Review the latest customer update before resolving or closing". It does not mention that a manager must decide.
- The list of closed tickets for review requests stops at 25 without saying so.

## What stands between this build and production

| Risk or gap | Why it matters | Suggested owner | Evidence needed |
|---|---|---|---|
| No real Gmail, Shopify, CloudTalk, Judge.me, payment or AI connection. Every result is simulated | Real services fail, repeat and arrive out of order in ways a simulation does not | Integration developer, with each account's owner | Sandbox tests of delivery, duplicates, missed events, expired access and outages |
| No independent security review | The checks here were made by the same project that wrote the code | External security tester | Penetration test report with findings closed |
| No TLS, secret store, single sign-on or second factor. Passwords only, with links held in a local folder | Customer data would be exposed | Infrastructure and security lead | Hardened staging, secure cookies on, secrets outside the code |
| Backups are local, unencrypted and made by hand | A lost computer loses everything | Operations | Automatic encrypted off-site backups, and a timed restore on another computer |
| One database, one computer, one worker | No failover, and capacity is unknown under many people | Infrastructure lead | Load test at expected volume, failover test, monitoring and alerts |
| Privacy: retention, deletion and access requests for UK, US and French customers are not decided | Legal duties | Data protection lead | Written retention rules and a data protection assessment |
| Moving real history from today's system is not built. Only the sample import is | Records could be lost or merged wrongly | Data steward | Trial migration, reconciled |
| Injury and dispute phrases are a word list in English and French | A new wording can be missed | Safety lead | Review of real, anonymised messages; manual flagging stays |
| Finance figures and deadlines are demonstration defaults, such as the one-hour reminder | Wrong deadlines lose disputes | Finance lead | Confirmed provider deadlines and refund limits |
| Only Chromium was used. No screen reader or real phone | Some staff may not be able to work | QA lead | Safari, Firefox, Edge, a real phone and a screen reader |
| French texts were not reviewed by a French speaker | Tone and accuracy with customers | France lead | Signed review of the wording |

## Before a production decision

1. The owner confirms the details of the three rules above.
2. A developer who did not write it reviews the code.
3. Named staff complete `Phoenix-V74-Approved/acceptance/Staff-UAT.csv` in a copy and sign their own fields.
4. Finance, Safety and access-control reviewers sign separately.
5. Every row of the table above has its evidence.
6. The owner gives explicit release approval.
