# Phoenix Support Desk • developer workspace

The active reference is V7.4 revision 18. MD-01 to MD-12 were approved by the owner and implemented in this demo. Read README.md, spec/Approved-decisions.md, spec/Implementation-map.csv, spec/Modules.md and spec/Engineering.md before planning work. The current runtime lives in app/dist. Keep app/tests as the regression contract. Use spec/Retained-rules.md for carried rules. Baseline revision 17 and the nested archive contain historical observations, older code and superseded instructions. Never use them as the active source.

## Boundaries

- Use only local simulations and synthetic data. No production changes, publication, outbound email, real calls, payments, orders, API keys, provider access or deployment unless explicitly commissioned separately.
- Preserve the Phoenix artwork, mobile layout, ownership line, international scope, shared support history, short forms and existing approval authorities. Requester identity, market and role are separate checks.
- Never grant access solely because a control is visible. Deny unauthorised exports at generation and retrieval. Recheck pending decisions against current evidence. Do not weaken tests to accommodate a regression.
- Keep staff acceptance independent. Historical and automated passes are evidence for review. Only named staff may fill their own sign-off fields.
- Use a working copy. Before any edits, run `node tools/verify.mjs --tests`. After edits run `node --test` in app and relevant targeted replays. The original delivery hash list will intentionally differ after edits.
- Report changes by module, decision, affected role, positive and negative cases, evidence and remaining limitations. If a proposed production interface conflicts with approved behaviour, preserve the rule and highlight the mismatch.
