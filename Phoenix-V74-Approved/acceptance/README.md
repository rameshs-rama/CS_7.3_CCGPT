# Acceptance procedure

Copy these CSVs to a staff working folder. Use UTF-8 and import identifiers as text. Assign module reviewers with Module-checklist.csv. Find the module's primary scenarios in Staff-UAT.csv and the applicable MD tests in Decision-tests.csv. Use current demo evidence as a reference, then repeat in isolated staging with real role provisioning and test provider accounts before launch.

1. Record build, tester, market, starting user, input IDs and time. Reset the demo between unrelated scenarios. Keep the current session open when changing demo roles within a scenario.
2. Perform each action and the specified refusal or recovery. Verify the owner, audit time, event order, amount, customer communication and remaining tasks. For downloads compare the saved file with the applied scope and preserve its checksum.
3. Record Pass, Fail or Blocked in the staff column, plus date and evidence. Log issue, impact, role and reproducible steps for every exception. Recheck the correction on a fresh build and obtain independent operational sign-off.
4. Record a module decision only after its assigned scenarios and related decision checks are complete. Finance, Safety and access-control failures block production. Exercise concurrent actions and server-side refusal separately.

The 147 records are simulated primary scenarios with additional challenges for people to investigate. A simulated pass covers the implemented assertions, not every future staging exercise. A requirement section is a design reference, not an additional passing test. Historical observations are kept for audit. Some cases have supporting evidence outside the original runner, including C01, C04, C33, C38, A18–A22 and F09. See Verification.md.
