"""What the My work page counts and previews (reference: portal.js dashboard, myHandovers)."""
from . import reminders
from .access import terminal

TILES = ("Mine", "Overdue", "Decisions", "Rejected")


def today(ws, user):
    active = [t for t in ws.tickets if not terminal(t)]
    opened = [t for t in active if not t.get("test")]
    return {"open": opened, "own": [t for t in opened if t.get("ownerId") == user["id"]],
            "notices": [t for t in active if user["id"] in (t.get("workNotice") or {}).get("recipients", [])],
            # The same lists as the Follow-ups tabs, so a count and the page behind it cannot disagree.
            "tasks": {view: reminders.matching_tasks(ws, user, view=view) for view in TILES}}
