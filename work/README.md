# Phoenix Gravity support desk V7.4: local working build

A persistent, multi-person build of the approved V7.4 demo (revision 18, `307d0c5d423a`) for developer review. Every record is synthetic. It never connects to Gmail, Shopify, CloudTalk, Judge.me, a payment provider or an AI model, and it listens only on this computer.

**Production status: NO-GO.** See [`reports/RELEASE.md`](reports/RELEASE.md).

© Owned by RAMA Pure Water Pvt Ltd

## Start

You need Linux or WSL with Python 3.12, Node 22, PostgreSQL 16, Redis 7 and Nginx. On Ubuntu 24.04:

```bash
sudo apt-get install -y python3.12-venv postgresql-16 redis-server nginx
```

Then, from the repository root:

```bash
./work/scripts/stack.sh start
```

The first start installs the Python and Node packages, creates the database, applies the migrations, loads the synthetic records and builds the interface. Open <http://127.0.0.1:8480/> and sign in.

| Mode | Address | Use |
|---|---|---|
| `desk` (default) | <http://127.0.0.1:8480/> | Real sign-in. What each person may do comes from their account |
| `demo` | <http://127.0.0.1:8481/> | The approved "Demo role" menu and sample journeys, for comparing with the reference |
| `test` | <http://127.0.0.1:8482/> | Sign-in plus a clock control, for the automated checks |

Each mode has its own database. `stack.sh start demo` starts the second one, and so on.

## Accounts

All of them are synthetic. The password for each is `phoenix-local-only`.

| Email | Person | Roles | Market |
|---|---|---|---|
| `ramesh.demo@example.com` | U1 | Super Admin | All |
| `rithika.demo@example.com` | U2 | CS Executive | All |
| `brinda.demo@example.com` | U3 | CS Executive | All |
| `naveen.demo@example.com` | U4 | Country Manager + CS Executive | United Kingdom |
| `divya.demo@example.com` | U5 | Head of CS + CS Executive | All |
| `logistics.demo@example.com` | U6 | Logistics | All |
| `finance.demo@example.com` | U7 | Finance | All |
| `developer.demo@example.com` | U-DEVELOPER | Developer | All |

New accounts and password resets: no email is sent. The one-use link is written to `work/var/mail/<mode>/` on this computer. A new person opens the link, chooses a password, and an administrator then sets the account to Active.

## Daily commands

| Command, from the repository root | What it does |
|---|---|
| `./work/scripts/stack.sh status` | Shows what is running |
| `./work/scripts/stack.sh restart [mode]` | Restarts one mode; records stay |
| `./work/scripts/stack.sh stop` | Stops everything; records stay |
| `./work/scripts/stack.sh reset [mode]` | **Deletes that mode's records** and loads the synthetic ones again. This is the demo's "Reset demo" |
| `./work/scripts/stack.sh migrate [mode]` | Applies new migrations without starting the desk |

Migrations are in `backend/migrations/versions`. `start`, `restart` and `migrate` apply whatever is missing.

## Backup, restore, rollback

```bash
./work/scripts/stack.sh backup desk
```

This writes a dated `.dump` file and its checksum to `work/var/backup/` and prints the file's name. Use that name below.

```bash
./work/scripts/stack.sh check-backup work/var/backup/NAME.dump
```

This restores the file into a separate database, counts the rows of every table and removes that database again. The running desk is untouched.

```bash
./work/scripts/stack.sh restore work/var/backup/NAME.dump desk
```

A damaged file is refused before anything changes. The records being replaced are kept in a database named `phoenix_before_<date>`. Everyone signs in again, and old links and files stop working, because someone may have lost access since the backup was made.

```bash
./work/scripts/stack.sh rollback desk
```

This goes back to the records that the last restore replaced. To go back to an earlier version of the code, take a backup first, check out that version, and restore the backup made with it: a newer database is not converted back.

Backups stay on this computer and are not encrypted. Copying them elsewhere, encrypting them and scheduling them are production work.

## Tests

| Command | What it checks | Needs |
|---|---|---|
| `cd work/app && node --test` | The approved reference package's own 708 tests | Node |
| `cd work/backend && .venv/bin/python -m pytest tests -n 3` | API, database, concurrency, comparison with the approved code, the 60 decision checks, the scenarios and the 210 approval combinations | PostgreSQL, Redis (started by the tests) |
| `./work/scripts/browser.sh` | Every screen in Chromium: mouse, keyboard, 390 and 320 pixels, slow and failing lines, and the 384 menu outcomes. **Resets the test and demo records** | Playwright with Chromium |
| `python3 work/acceptance/recovery.py` | Restart, lost processes, lost cache, lost database, backup, restore, rollback, large download. **Resets the test records** | The machine to itself |
| `node work/acceptance/run.cjs browser.cjs http://127.0.0.1:8481/ <new folder>` | The approved package's own browser script, unchanged, against this build's demo mode | Playwright |
| `python3 work/acceptance/traceability.py` | Rebuilds `reports/TRACEABILITY.csv` from the recorded results | Results of the runs above |

How the supplied scripts are adapted is described at the top of `acceptance/run.cjs`. Results are in [`evidence/`](evidence): `reference/` for the approved package, everything else for this build.

## Containers

A second way to run the same stack, for a computer with Docker:

```bash
docker compose -f work/infra/docker/compose.yaml up --build
```

Open <http://127.0.0.1:8490/>. The records stay in a Docker volume until `docker compose -f work/infra/docker/compose.yaml down -v`, which deletes them. The passwords in that file are placeholders for this computer only.

## How it is built

| Part | Technology | Where |
|---|---|---|
| Interface | React 19, React Router, TanStack Query, Vite, with the approved artwork, layout and wording | `frontend/` |
| API | FastAPI on Python 3.12, two processes | `backend/phoenix/api` (addresses), `backend/phoenix/domain` (rules) |
| Records | PostgreSQL 16. The application account cannot change the schema | `backend/migrations` |
| Cache | Redis: sign-in limits and shortcuts only. The desk keeps working without it | `backend/phoenix/cache.py` |
| Background work | One worker: deadlines, reminders, expiry | `backend/phoenix/worker.py`, `backend/phoenix/background` |
| Front door | Nginx: serves the interface and shares requests between the API processes | `infra/` |

Every change goes through `backend/phoenix/commands.py`: one transaction, permissions and record version checked again when it is saved, the audit entry in the same transaction, and a key that makes a repeated press harmless.

`app/` and `qa/` are working copies of the approved package, used for comparison. `../Phoenix-V74-Approved/` is the approved package itself and is never changed.

## Reports

- [`reports/PROGRESS.md`](reports/PROGRESS.md): what was built, found and fixed, module by module
- [`reports/TRACEABILITY.csv`](reports/TRACEABILITY.csv): every requirement, scenario and decision check with its code, test and result
- [`reports/UAT.md`](reports/UAT.md): test results and limits
- [`reports/RELEASE.md`](reports/RELEASE.md): release recommendations and open risks
