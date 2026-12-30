# Release recommendations: Phoenix V7.4 local build

Build: V7.4 revision 18, reference `307d0c5d423a`, branch `claude/upbeat-bohr-3k1geq`. 30 December 2026.
Evidence: [`UAT.md`](UAT.md), [`TRACEABILITY.csv`](TRACEABILITY.csv), [`PROGRESS.md`](PROGRESS.md).

| Use | Recommendation | Condition |
|---|---|---|
| **Developer review** | **GO** | Runs on one computer with synthetic records. See [`../README.md`](../README.md) |
| **Staff UAT** | **GO, once someone has reviewed the code and named the testers** | On an isolated staging computer or this local build, with synthetic records only. The three business questions below should be answered first, because they change what testers should expect |
| **Production** | **NO-GO** | Nothing below has been done, and nobody has signed |

No staff member has tested or signed this build. The sign-off columns are blank on purpose.

## Business questions for the owner

The build follows the approved demo in each case. The recommendation is mine; the decision is yours.

| No. | Question | Now, as approved | Recommendation |
|---|---|---|---|
| 1 | May a manager approve a waiver of a whole return that they asked for themselves? | Yes. MD-01 covers only replacements without a return | Require a second person, as for replacements |
| 2 | When a return is expected, may more units be sent out than the customer bought? | Yes, no limit | Limit it to the quantity bought |
| 3 | Two customers' tickets on one order number can record different original payments, for example 162 and 500. Which counts? | Each keeps its own | Hold the second refund until Finance settles the amount |

Smaller points kept as in the demo, to confirm or change:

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

1. The owner answers the three questions above.
2. A developer who did not write it reviews the code.
3. Named staff complete `Phoenix-V74-Approved/acceptance/Staff-UAT.csv` in a copy and sign their own fields.
4. Finance, Safety and access-control reviewers sign separately.
5. Every row of the table above has its evidence.
6. The owner gives explicit release approval.
