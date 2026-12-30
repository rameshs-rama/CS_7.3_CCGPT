"""Builds work/reports/TRACEABILITY.csv from the approved lists and the results recorded on this build. Nothing in it is typed by hand
except where each module and decision lives in the code.

    python3 work/acceptance/traceability.py

Reads: work/evidence/backend/junit.xml, work/evidence/browser/*/results.json. A case with no test is written as "Not run"."""
import ast, collections, csv, glob, json, pathlib, re, sys, xml.etree.ElementTree as xml

WORK = pathlib.Path(__file__).resolve().parents[1]
REF = WORK.parent / "Phoenix-V74-Approved"
PAGES = dict(M01="MyWork", M02="Inbox", M03="Calls", M04="Customers", M05="NewQuery", M06="Tickets", M07="Requests", M08="Followups", M09="Logistics", M10="Reviews", M11="Knowledge", M12="Insights", M13="AiInsights", M14="Exports",
             M15="Connections", M16="Automation", M17="DeveloperTools", M18="Plan", M19="Masters", M20="Masters", M21="Masters", M22="Users", M23="Resets", M24="Profile")
APIS = dict(M01="m01_my_work", M02="m02_email", M03="m03_calls", M04="m04_customers", M05="m05_new_query", M06="m06_tickets", M07="m07_requests", M08="m08_followups", M09="m09_logistics m09_finance", M10="m10_reviews", M11="m11_knowledge",
            M12="m12_insights", M13="m13_ai_insights", M14="m14_exports", M15="m15_connections", M16="m16_automation", M17="m17_developer", M18="", M19="m19_m21_masters", M20="m19_m21_masters", M21="m19_m21_masters", M22="m22_users", M23="m23_resets", M24="m24_profile")
SUITES = dict(M01="my-work", M02="inbox", M03="calls", M04="customers", M05="new-query", M06="tickets", M07="requests", M08="followups", M09="logistics", M10="reviews", M11="knowledge", M12="insights", M13="ai-insights", M14="exports", M15="connections",
              M16="automation", M17="developer", M18="developer", M19="masters", M20="masters", M21="masters", M22="admin", M23="admin", M24="admin")
DECISIONS = {"MD-01": "replacements requests access", "MD-02": "reservations dispatch replacements", "MD-03": "timing tasks", "MD-04": "timing contacts", "MD-05": "calls", "MD-06": "signals triage concerns", "MD-07": "disputes refunds payments verification concerns",
             "MD-08": "ai_insights exports", "MD-09": "insights", "MD-10": "insights exports", "MD-11": "downloads exports review_package", "MD-12": "corrections"}


def table(name):
    with open(REF / name, encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def case_of(function):
    name = function.split("[")[0]
    if m := re.match(r"test_md_(\d\d)_t(\d\d)", name):
        return f"MD-{m[1]}-T{m[2]}"
    if m := re.match(r"test_uat_service_s(\d\d)", name):
        return f"Service S{m[1]}"
    if m := re.match(r"test_uat_fin_([a-z]+)", name):
        return "FIN-" + m[1].capitalize()
    if m := re.match(r"test_uat_([a-z]+\d\d)", name):
        return m[1].upper()


def backend():
    """{(file, function): [passed, not passed]}, and the note of every acceptance test."""
    seen, notes = collections.defaultdict(lambda: [0, 0]), {}
    for case in xml.parse(WORK / "evidence/backend/junit.xml").iter("testcase"):
        file = case.get("classname").split(".")[-1]
        bad = any(x.tag in ("failure", "error", "skipped") for x in case)
        seen[file, case.get("name").split("[")[0]][bad] += 1
    for path in (WORK / "backend/tests").glob("test_accept*.py"):
        for node in ast.parse(path.read_text()).body:
            if isinstance(node, ast.FunctionDef) and ast.get_docstring(node):
                notes[path.stem, node.name] = " ".join(ast.get_docstring(node).split())
    return seen, notes


def main():
    results, notes = backend()
    by_case = collections.defaultdict(list)
    for (file, name), (good, bad) in results.items():
        if case := case_of(name):
            by_case[case].append((f"backend/tests/{file}.py::{name}", bad == 0 and good > 0, notes.get((file, name), "")))
    screens, whole = [], {}
    for path in sorted(glob.glob(str(WORK / "evidence/browser/*/results.json"))):
        data = json.load(open(path))
        whole[data["suite"]] = data
        screens += [(data["suite"], r["label"], r["result"] == "pass") for r in data["rows"]]
    scenarios, decisions = table("acceptance/Staff-UAT.csv"), table("acceptance/Decision-tests.csv")
    for case in [r["Case ID"] for r in scenarios] + [r["Test ID"] for r in decisions]:
        word = re.compile(r"(?<![\w#-])" + re.escape(case) + r"(?![\w])")
        by_case[case] += [(f"browser/{s}.cjs · {label}", ok, "") for s, label, ok in screens if word.search(label)]

    def outcome(tests):
        return "Not run" if not tests else "Pass" if all(ok for _, ok, _ in tests) else "FAIL"

    def files(module):
        api = [f"backend/phoenix/api/{x}.py" for x in APIS[module].split()]
        found = [f"backend/phoenix/domain/{n}.py" for x in api for line in re.findall(r"^from \.\.domain(?:\.(\w+))? import (.+)$", (WORK / x).read_text(), re.M) for n in ([line[0]] if line[0] else re.findall(r"\w+", line[1])) if (WORK / f"backend/phoenix/domain/{n}.py").exists()]
        return " | ".join([*api, *dict.fromkeys(found), f"frontend/src/pages/{PAGES[module]}.jsx"])

    def module_tests(module):
        marks = [x.split("_")[0] for x in APIS[module].split()] or ["m17"]
        mine = [v for (file, _), v in results.items() if any(re.search(rf"_{m}(_|$)", file) for m in marks) or module in ("M20", "M21") and "_m20_" in file or module in ("M22", "M23", "M24") and "_m22_" in file]
        suite = whole.get(SUITES[module])
        good, bad = sum(v[0] for v in mine), sum(v[1] for v in mine)
        return f"{good} server tests, {suite['passed'] if suite else 0} browser checks", bad == 0 and good > 0 and suite and not suite["failed"]

    rows = []
    maps = {r["ID"]: r for r in table("spec/Requirement-map.csv")}
    for r in table("spec/Requirements.csv"):
        module = r["Module"] if re.fullmatch(r"M\d\d", r["Module"]) else r["ID"][:3]
        cases = [c.strip() for c in maps[r["ID"]]["Case IDs"].split("|") if c.strip()]
        states = [outcome(by_case[c]) for c in cases]
        said, fine = module_tests(module)
        rows.append(["Requirement", r["ID"], module, r["Section"], r["Requirement"], r["Approved controls"], " | ".join(cases), files(module), "The cases named here, plus the module's own suites: " + said,
                     "Pass" if fine and all(s == "Pass" for s in states) else "FAIL" if "FAIL" in states or not fine else "Not run", "Drawn from the named cases and the module's suites. There is no separate test for this section.", ""])
    for r in scenarios:
        tests = by_case[r["Case ID"]]
        rows.append(["Scenario", r["Case ID"], r["Module ID"], r["Module"], r["Scenario"], r["Other applicable module checks"], r["Case ID"], files(r["Module ID"]), " | ".join(t for t, *_ in tests), outcome(tests), next((n for *_, n in tests if n), "Checked on screen"), ""])
    for r in decisions:
        tests = by_case[r["Test ID"]]
        code = " | ".join(f"backend/phoenix/domain/{x}.py" for x in DECISIONS[r["Decision"]].split())
        rows.append(["Decision check", r["Test ID"], r["Modules"].replace(" ", " | "), r["Decision"], r["Setup and action"], r["Decision"], r["Original case"], code, " | ".join(t for t, *_ in tests), outcome(tests), next((n for *_, n in tests if n), "Checked on screen"), ""])
    for path in {p for row in rows for p in row[7].split(" | ")}:
        assert (WORK / path).exists(), path
    unknown = set(by_case) - {r["Case ID"] for r in scenarios} - {r["Test ID"] for r in decisions}
    assert not unknown, f"tests named for cases that do not exist: {unknown}"
    with open(WORK / "reports/TRACEABILITY.csv", "w", encoding="utf-8-sig", newline="") as f:
        out = csv.writer(f)
        out.writerow(["Kind", "ID", "Module", "Title", "Requirement or steps", "Decisions", "Case IDs", "Implementation (in work/)", "Tests on this build (in work/)", "Result on this build", "What the test shows", "Staff sign-off (named staff only)"])
        out.writerows([["'" + c if str(c)[:1] in "=+-@" and c else c for c in row] for row in rows])
    for kind, group in collections.Counter((r[0], r[9]) for r in rows).items():
        print(*kind, group)
    print("Not passing:", [r[1] for r in rows if r[9] != "Pass"])
    sys.exit(any(r[9] != "Pass" for r in rows))


main()
