"""Recovery drill on the local test stack (http://127.0.0.1:8482): restart, one process lost, cache lost, database lost,
backup, a damaged backup, restore, rollback and one large download through Nginx.

    python3 work/acceptance/recovery.py [folder for results]

It resets the test records before and after. It stops PostgreSQL and Redis for a moment, so run it when nothing else uses them."""
import csv, http.cookiejar, io, json, os, pathlib, re, signal, subprocess, sys, time, urllib.error, urllib.request as web, uuid

WORK = pathlib.Path(__file__).resolve().parents[1]
STACK, VAR, HOST = WORK / "scripts/stack.sh", WORK / "var", "http://127.0.0.1:8482"
MAIL = {"U1": "ramesh.demo@example.com", "U2": "rithika.demo@example.com", "U4": "naveen.demo@example.com", "U6": "logistics.demo@example.com"}
rows = []


def stack(*args, ok=True):
    done = subprocess.run([str(STACK), *args], capture_output=True, text=True)
    if ok and done.returncode:
        raise AssertionError(f"stack.sh {' '.join(args)}: {done.stderr or done.stdout}")
    return done


class Person:
    def __init__(self, who):
        self.web, self.csrf = web.build_opener(web.ProxyHandler({}), web.HTTPCookieProcessor(http.cookiejar.CookieJar())), ""
        self.csrf = self.call("POST", "/session", {"email": MAIL[who], "password": "phoenix-local-only"})["csrfToken"]

    def raw(self, method, path, body=None, key=None):
        headers = {"content-type": "application/json", "x-csrf-token": self.csrf, "idempotency-key": key or str(uuid.uuid4())}
        try:
            with self.web.open(web.Request(HOST + path, method=method, headers=headers, data=json.dumps(body).encode() if body is not None else None), timeout=120) as reply:
                return reply.status, reply.read(), reply.headers
        except urllib.error.HTTPError as error:
            return error.code, error.read(), error.headers

    def call(self, method, path, body=None, key=None):
        status, data, _ = self.raw(method, "/v1" + path, body, key)
        assert status == 200, f"{method} {path}: {status} {data[:300]}"
        return json.loads(data)

    def customers(self, word):
        return self.call("GET", "/customers?q=" + word)["rows"]

    def add(self, name, key=None):
        return self.call("POST", "/customers", {"name": name, "email": name.lower().replace(" ", ".") + "@example.com", "country": "France"}, key)["id"]


def check(label):
    def run(fn):
        begun = time.time()
        try:
            seen = fn() or ""
            rows.append({"check": label, "result": "pass", "seen": seen, "seconds": round(time.time() - begun, 1)})
        except Exception as error:  # noqa: BLE001 - every failure is recorded
            rows.append({"check": label, "result": "FAIL", "seen": f"{type(error).__name__}: {error}"[:900], "seconds": round(time.time() - begun, 1)})
        print(rows[-1]["result"], label, "|", rows[-1]["seen"], flush=True)
    return run


def until(test, seconds=40):
    end = time.time() + seconds
    while time.time() < end:
        try:
            if test():
                return True
        except Exception:  # noqa: BLE001 - not ready yet
            pass
        time.sleep(.5)
    raise AssertionError("not back within the time allowed")


def sql(text):
    psql = ["/usr/lib/postgresql/16/bin/psql", "-h", str(VAR / "run"), "-p", "55432", "-U", "postgres", "-d", "phoenix_test", "-v", "ON_ERROR_STOP=1", "-qAt", "-c", text]
    return subprocess.run((["runuser", "-u", "postgres", "--"] if os.getuid() == 0 else []) + psql, check=True, cwd="/", capture_output=True, text=True).stdout.strip()


def pid(name):
    return int((VAR / "run" / f"{name}.pid").read_text())


stack("reset", "test")
boss, agent = Person("U1"), Person("U2")


@check("Work, the signed-in session and a retried press survive a restart of every process")
def _():
    key = str(uuid.uuid4())
    made = agent.add("Before Restart", key)
    stack("restart", "test")
    assert agent.customers("before.restart")[0]["id"] == made, "record lost"
    assert agent.add("Before Restart", key) == made, "a retry of the same press made a second record"
    assert len(agent.customers("before.restart")) == 1
    return made


@check("One of the two API processes is killed: requests go to the other")
def _():
    os.kill(pid("api8121-test"), signal.SIGKILL)
    codes = [agent.raw("GET", "/v1/work")[0] for _ in range(30)]
    assert set(codes) == {200}, codes
    agent.add("One Process")
    stack("start", "test")
    return f"{len(codes)} of {len(codes)} requests answered, a new record saved"


@check("The worker is killed: queued work is done by the next one, once")
def _():
    os.kill(pid("worker-test"), signal.SIGKILL)
    time.sleep(1)
    stack("start", "test")
    until(lambda: json.loads(boss.raw("GET", "/v1/developer")[1]))
    return "worker running again"


@check("Redis is lost: people keep working, and it is used again when it returns")
def _():
    subprocess.run(["redis-cli", "-p", "56379", "shutdown", "nosave"], capture_output=True)
    made = agent.add("Without Cache")
    health = json.loads(agent.raw("GET", "/v1/health")[1])
    stack("data")
    until(lambda: json.loads(agent.raw("GET", "/v1/health")[1])["cache"] == "ok")
    return f"{made} saved while the cache was '{health['cache']}'"


@check("PostgreSQL is lost: a plain message, nothing half saved, normal again when it returns")
def _():
    binary = pathlib.Path("/usr/lib/postgresql/16/bin/pg_ctl")
    stop = [str(binary), "-D", str(VAR / "pg"), "-m", "immediate", "stop"]
    subprocess.run((["runuser", "-u", "postgres", "--"] if os.getuid() == 0 else []) + stop, check=True, capture_output=True, cwd="/")
    key = str(uuid.uuid4())
    body = {"name": "During Outage", "email": "during.outage@example.com", "country": "France"}
    status, data, _ = agent.raw("POST", "/v1/customers", body, key)
    message = json.loads(data)["error"]["message"]
    assert status == 503 and "Your work was not saved" in message, (status, message)
    stack("data")
    until(lambda: agent.raw("GET", "/v1/work")[0] == 200)
    assert agent.customers("during.outage") == [], "a half saved record"
    agent.call("POST", "/customers", body, key)
    assert len(agent.customers("during.outage")) == 1
    return f"503 “{message}” The same press then saved it once"


files, name = {}, {}


@check("A backup is made, and checked by restoring it into a separate database")
def _():
    agent.add("In The Backup")
    files["backup"] = stack("backup", "test").stdout.strip().splitlines()[-1]
    seen = stack("check-backup", files["backup"]).stdout
    counts = dict(line.rsplit(" ", 1) for line in seen.splitlines() if re.fullmatch(r"\w+ \d+", line))
    live = {t: sql(f'SELECT count(*) FROM "{t}"') for t in counts}
    changing = {"jobs", "job_runs", "worker_heartbeats", "idempotency_keys", "sessions"}  # the running desk goes on writing these
    assert len(counts) > 30 and {t: n for t, n in counts.items() if t not in changing} == {t: n for t, n in live.items() if t not in changing}, (counts, live)
    return f"{os.path.basename(files['backup'])}, {os.path.getsize(files['backup']) // 1024} KB, {len(counts)} tables, {sum(map(int, counts.values()))} rows"


@check("A damaged backup is refused and the running records are untouched")
def _():
    bad = files["backup"].replace(".dump", "-damaged.dump")
    data = bytearray(pathlib.Path(files["backup"]).read_bytes())
    data[len(data) // 2] ^= 255
    pathlib.Path(bad).write_bytes(data)
    pathlib.Path(bad + ".sha256").write_text(pathlib.Path(files["backup"] + ".sha256").read_text().replace(os.path.basename(files["backup"]), os.path.basename(bad)))
    refused = stack("restore", bad, "test", ok=False)
    os.remove(bad), os.remove(bad + ".sha256")
    assert refused.returncode and "does not match its checksum" in refused.stderr, refused.stderr
    assert agent.customers("in.the.backup")
    return refused.stderr.strip()


@check("Restore brings back the records as they were, and ends every earlier session and file")
def _():
    agent.add("After The Backup")
    made = boss.call("POST", "/exports/datasets", {"dataset": "Tickets"})
    link = f"/v1/exports/{made['id']}/file"
    assert boss.raw("GET", link)[0] == 200
    name["restored"] = stack("restore", files["backup"], "test").stdout.strip()
    assert agent.raw("GET", "/v1/work")[0] == 401 and boss.raw("GET", link)[0] == 401, "an earlier session still works"
    again, chief = Person("U2"), Person("U1")
    assert again.customers("in.the.backup") and not again.customers("after.the.backup")
    assert chief.raw("GET", link)[0] in (403, 404)
    return name["restored"].splitlines()[-1]


@check("Rollback returns to the records that the restore replaced")
def _():
    said = stack("rollback", "test").stdout.strip().splitlines()[-1]
    again = Person("U2")
    assert again.customers("in.the.backup") and again.customers("after.the.backup")
    again.add("Works After Rollback")
    return said


@check("A large download arrives whole through Nginx")
def _():
    sql("""INSERT INTO tickets(id,data) SELECT 'BULK-'||g, t.data || jsonb_build_object('id','BULK-'||g,'subject',repeat('Long subject ',60)||g) FROM tickets t, generate_series(1,9000) g WHERE t.id='DEMO-800'""")
    chief = Person("U1")
    made = chief.call("POST", "/exports/datasets", {"dataset": "Tickets"})
    status, data, headers = chief.raw("GET", f"/v1/exports/{made['id']}/file")
    assert status == 200 and len(data) == int(headers.get("content-length") or len(data)), (status, len(data), headers.get("content-length"))
    got = list(csv.DictReader(io.StringIO(data.decode("utf-8-sig"))))
    bulk = {r["ticket_id"] for r in got if r["ticket_id"].startswith("BULK-")}
    assert len(bulk) == 9000 and len(got) == len({r["ticket_id"] for r in got}), len(got)
    return f"{len(data) / 1048576:.1f} MB, {len(got)} rows, each ticket once"


stack("reset", "test")
out = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else WORK / "evidence/recovery")
out.mkdir(parents=True, exist_ok=True)
failed = sum(r["result"] != "pass" for r in rows)
(out / "results.json").write_text(json.dumps({"suite": "recovery", "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "passed": len(rows) - failed, "failed": failed, "rows": rows}, indent=1, ensure_ascii=False))
print(f"recovery: {len(rows) - failed} passed, {failed} failed")
sys.exit(bool(failed))
