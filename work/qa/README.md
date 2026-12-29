# Replay the additional tests

Use a fresh working copy. The Node-only entry point at the package root requires no downloads. These optional suites need extra tools. Run the commands below from qa with Python 3.12, UTF-8 mode, assertions enabled and Node 22. The original replay used jsdom 26.1.0. Dependencies are deliberately excluded. Use an approved local package source if required.

## Local form and role scenarios

```text
npm install --ignore-scripts --no-audit --no-fund
python -X utf8 all.py
```

Expected output includes `Total 45 failures 0`, `62 files compared` and `147 unique simulated case results validated`. This includes an independent role matrix, function checks, UI journeys, data comparisons and the 23 targeted DOM scenarios. The name run147 in the log covers the first 115 regular cases and a ledger detail file. scenario-check.py also reads the 25 service cases and four extra cases and checks the three successful ledger outcomes. The QA scripts write under qa only. The sealed evidence at the root is independent.

## Chrome download replay

Use a running local preview on port 8474, Chrome and a compatible Playwright package. Either point PLAYWRIGHT_PATH to an installed copy or install Playwright locally in the working copy. Do not supply a live business URL. From qa, use fresh output directories.

```text
node browser.cjs http://127.0.0.1:8474/ downloads
python -X utf8 check_files.py downloads
node france.cjs http://127.0.0.1:8474/ market-check
```

Chrome writes 29 files in the main run and two market-specific CSVs in a new session. The negative test intentionally requests a revoked blob URL after switching users. Expect that request to fail. The loopback preview may block external font requests. The records are synthetic. Dates, generated numbers, bytes and hashes can vary between sessions. Date-specific fixtures use the December 2026 review context. Rebase fixed windows if replaying on a different date, record the fixture change and rerun the paired assertions. Never compare file hashes from separate sessions as evidence of a defect.

To validate the enclosed Chrome files without a browser, copy evidence/hosted to a scratch directory and run `python -X utf8 check_files.py PATH_TO_COPY`. This regenerates Downloads.csv and validation.json in the copy. Use validate_download.py for individual files with the JSON from the same session.
