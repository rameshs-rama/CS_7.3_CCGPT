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
