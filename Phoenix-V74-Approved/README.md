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
