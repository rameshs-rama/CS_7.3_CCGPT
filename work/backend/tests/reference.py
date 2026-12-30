"""Compares the Python port with the approved JavaScript modules on identical records."""
import copy
import json
import os
import re
import subprocess
from pathlib import Path

from phoenix.domain.catalog import category_choices
from phoenix.errors import Refused
from phoenix.seed import reference
from phoenix.workspace import SPECS, MemoryStore, Workspace

TOOLS = Path(__file__).resolve().parents[2] / "tools"
ANCHOR = "2026-12-29T09:00:00.000Z"


class Reference:
    def __init__(self):
        self.process = subprocess.Popen(["node", str(TOOLS / "ref-runner.mjs")], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                        text=True, encoding="utf8", env={**os.environ, "TZ": "Asia/Kolkata"})

    def ask(self, **step):
        self.process.stdin.write(json.dumps(step) + "\n")
        self.process.stdin.flush()
        line = self.process.stdout.readline()
        if not line:
            raise RuntimeError("The reference runner stopped")
        return json.loads(line)

    def close(self):
        self.process.stdin.close()
        self.process.wait(10)


def tidy(value, by_desk=False):
    """Child lists are always present in the port; whole floats and integers are the same JSON number."""
    if isinstance(value, dict):
        if by_desk and value.get("action") == "Deadline missed" and "actorId" in value:
            value = {**value, "actorId": "system", "actor": "Workflow"}  # documented difference: the desk notices it, not the person who acts next
        return {k: tidy(v, by_desk) for k, v in value.items()}
    if isinstance(value, list):
        rows = [tidy(v, by_desk) for v in value]
        if by_desk:  # documented difference: the desk notes a missed Finance check and its escalation in either order, at one moment
            for n in range(1, len(rows)):
                if [r.get("action") if isinstance(r, dict) else None for r in rows[n - 1:n + 1]] == ["Finance review escalated", "Deadline missed"] and rows[n - 1]["at"] == rows[n]["at"]:
                    rows[n - 1:n + 1] = rows[n], rows[n - 1]
        return rows
    return int(value) if isinstance(value, float) and value.is_integer() else value


def differences(expected, actual, path=""):
    if isinstance(expected, dict) and isinstance(actual, dict):
        for key in sorted({*expected, *actual}):
            left, right = expected.get(key, "<absent>"), actual.get(key, "<absent>")
            if {json.dumps(left, default=str), json.dumps(right, default=str)} == {'"<absent>"', "[]"} and key in ("questions", "events", "waivers", "attempts"):
                continue
            yield from differences(left, right, f"{path}.{key}")
    elif isinstance(expected, list) and isinstance(actual, list):
        if len(expected) != len(actual):
            yield f"{path}: {len(expected)} entries in reference, {len(actual)} in port"
        for n, (left, right) in enumerate(zip(expected, actual)):
            yield from differences(left, right, f"{path}[{n}]")
    elif expected != actual:
        yield f"{path}: reference {json.dumps(expected, ensure_ascii=False)[:300]} · port {json.dumps(actual, ensure_ascii=False)[:300]}"


def _composer(state):
    """The approved page keeps unsent words and their AI draft in memory. The port keeps the words privately and the link in a table (BR-14)."""
    v7 = {k: v for k, v in state["v7"].items() if k not in ("replyDrafts", "replyLanguage", "replyAcknowledgements", "replyComposerHistory", "knowledgeVersions", "composerLinks")}
    links = {json.dumps([x["ticketId"], x["staffId"]], separators=(",", ":")): {"draftId": x["draftId"], "draftVersion": x["draftVersion"]} for x in state["v7"].get("composerLinks", []) if x["draftId"]}
    v7["replyProvenance"] = v7.get("replyProvenance") or links
    v7["ai"] = {**v7["ai"], "drafts": [{**d, "contextSnapshot": _known(json.loads(d["contextSnapshot"]))} for d in v7["ai"]["drafts"]]}
    return {**state, "v7": v7}


def _known(value):
    """JSON without the fields that say nothing: the reference omits a missing field, the port writes null."""
    if isinstance(value, dict):
        return {k: _known(v) for k, v in value.items() if v is not None and v != []}
    return [_known(v) for v in value] if isinstance(value, list) else value


class Pair:
    """One scenario executed on both sides, step by step."""

    def __init__(self, ref):
        self.ref = ref
        ref.ask(reset=True)
        self.state, _ = reference()
        self.now, self.user_id = ANCHOR, "U2"

    def at(self, value):
        self.now = value
        return self

    def acting(self, user_id):
        self.user_id = user_id
        return self

    def step(self, js, py, *, input=None, compare=True, state=True):
        """js: expression or body. py: function(ws, user, input). Returns the shared result or error text."""
        theirs = self.ref.ask(at=self.now, **{"as": self.user_id}, run=js, input=input)
        ws = Workspace(MemoryStore(copy.deepcopy(self.state)), self.now)
        user = {"id": "system", "name": "Workflow"} if self.user_id == "system" else ws.users.get(self.user_id)
        ws.actor = user
        try:
            value = py(ws, user, copy.deepcopy(input))
            ws.flush()
            ours, self.state = {"value": value}, ws.store.state
        except Refused as error:
            ours = {"error": error.message}
            if error.record:
                fresh = Workspace(MemoryStore(copy.deepcopy(self.state)), self.now, user)
                error.record(fresh)
                fresh.flush()
                self.state = fresh.store.state
        assert ours.get("error") == theirs.get("error"), f"reference: {theirs} · port: {ours}"
        if compare and "value" in theirs:
            found = list(differences(tidy(theirs["value"], by_desk=True), tidy(json.loads(json.dumps(ours["value"])), by_desk=True)))
            assert not found, "Different result:\n" + "\n".join(found[:20])
        if state:
            self.same_state()
        return ours.get("value", ours.get("error"))

    def same_state(self, ignore=()):
        theirs = self.ref.ask(state=True)["value"]
        # The reference stores a copy of the category list; the port derives it from the tree.
        self.state["masters"]["Categories"] = category_choices(Workspace(MemoryStore(copy.deepcopy(self.state)), self.now))
        theirs, ours = _composer(theirs), _composer(self.state)
        keep = lambda d: {k: v for k, v in d.items() if k not in ignore}
        found = list(differences(tidy(keep(theirs), by_desk=True), tidy(keep(ours), by_desk=True)))
        found = [f for f in found if not re.match(r"^\.(v7\.(ai|cloudtalk|knowledge|review|email)\w*(\.\w*Next)?|v7\.\w*Next)\b.*Next", f)]
        assert not found, f"{len(found)} differences from the reference:\n" + "\n".join(found[:25])


__all__ = ["ANCHOR", "Pair", "Reference", "SPECS"]
