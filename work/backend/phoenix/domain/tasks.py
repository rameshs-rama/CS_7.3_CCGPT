"""Follow-ups and their first deadlines (reference: operations.js TaskBook, MD-03).

The first missed deadline and its owner are kept for good. Moving a missed promise adds a
recovery time; it never becomes a new first deadline. Every change refreshes the next action,
owner and due time shown on the ticket and its linked records.
"""
from ..errors import Refused
from ..js import from_ms, future, ist_date, ms, stamp, written
from .access import assert_commitment_editor, manager_may_decide
from .questions import question_answered, question_revised

SYSTEM = {"id": "system", "name": "Workflow"}


class TaskBook:
    def __init__(self, ws, actor=None):
        self.ws, self.actor, self.now = ws, actor or SYSTEM, ws.now

    def owner(self, user_id):
        return (self.ws.users.get(user_id) or {}).get("name") or "Needs reassignment"

    def get(self, task_id):
        return self.ws.tasks.get(task_id)

    def open(self, ticket_id=None):
        rows = self.ws.tasks.where(status="open", **({"ticketId": ticket_id} if ticket_id else {}))
        self.check(rows)
        return sorted(rows, key=lambda t: ms(t["dueAt"]))

    def event(self, task, action, by=None, **detail):
        by = by or self.actor
        task["history"].append({"at": self.now, "actorId": by["id"], "actor": by["name"], "action": action, **detail})

    def check(self, tasks):
        """Record a passed deadline once, with whoever owned it at that moment. The desk notices it, never the person who acts next."""
        late = [t for t in tasks if t["status"] == "open" and not t.get("firstMissedAt") and ms(t["dueAt"]) < ms(self.now)]
        for task in late:
            task["firstMissedAt"], task["ownerAtFirstMiss"] = task["dueAt"], task["ownerId"]
            self.event(task, "Deadline missed", by=SYSTEM, deadline=task["dueAt"], ownerId=task["ownerId"])
        return late

    def create(self, *, title, owner_id, due_at, ticket_id=None, source_type="ticket", source_id=None, step="followup", coverage="complete", created_at=None, number=None):
        source_id = source_id or ticket_id
        existing = next((t for t in self.ws.tasks.where(sourceType=source_type, sourceId=source_id, step=step, status="open")), None)
        if existing:
            return existing
        if not title or ms(stamp(due_at)) is None:
            raise Refused("A task needs an action and a valid deadline.")
        at = stamp(due_at)
        task = {"id": f"TASK-{number or self.ws.next_id('task')}", "ticketId": ticket_id, "sourceType": source_type, "sourceId": source_id, "step": step, "title": title, "ownerId": owner_id,
                "status": "open", "createdAt": created_at or self.now, "dueAt": at, "originalDueAt": at, "completedAt": None, "firstMissedAt": None, "ownerAtFirstMiss": None,
                "coverage": coverage, "remindAt": future(-1, at), "history": []}
        self.ws.tasks.add(task)
        self.event(task, "Created", ownerId=owner_id, dueAt=at)
        self.check([task])
        self.sync(ticket_id)
        return task

    def transition(self, source_type, source_id, ticket_id, step, title, owner_id, due_at, reason):
        """The next step of a request, waiver or return. Its other open steps end with this one."""
        current = next((t for t in self.ws.tasks.where(sourceType=source_type, sourceId=source_id, step=step, status="open")), None)
        if not current:
            self.finish_source(source_type, source_id, reason)
            return self.create(ticket_id=ticket_id, source_type=source_type, source_id=source_id, step=step, title=title, owner_id=owner_id, due_at=due_at)
        if current["ownerId"] != owner_id or ms(current["dueAt"]) != ms(stamp(due_at)):
            self.revise(current, owner_id=owner_id, due_at=due_at, reason=reason)
        current["title"] = title
        self.sync(ticket_id)
        return current

    def _review_for(self, task):
        ticket = self.ws.tickets.get(task["ticketId"])
        notes = [*self.ws.messages.where(ticketId=task["ticketId"]), *((ticket or {}).get("pendingContacts") or [])]
        return next((m["escalation"] for m in notes if (m.get("escalation") or {}).get("taskId") == task["id"]), None)

    def finish(self, task, reason, status="completed", occurred_at=None):
        if not task or task["status"] != "open":
            return
        review = task.get("paymentReview") or {}
        if task["step"] == "verify-payment" and (not review.get("proof") or not review.get("verifiedBy") or review["verifiedBy"] != self.actor["id"] or status != "completed"):
            raise Refused("Complete the independent Finance check with payment evidence first.")
        if task["step"] == "email-escalation":
            decision, who, ticket = self._review_for(task) or {}, self.ws.users.get(self.actor["id"]), self.ws.tickets.get(task["ticketId"])
            if not ticket or not decision.get("decision") or not decision.get("reason") or not who or decision.get("reviewedBy") != who["id"] or not manager_may_decide(who, ticket) or status != "completed":
                raise Refused("Record an authorised manager decision in Email conversation first.")
        actual = stamp(occurred_at or self.now)
        if ms(actual) is None or ms(actual) > ms(self.now):
            raise Refused("Completion time must be a valid time, not in the future.")
        complete, created = task["coverage"] == "complete", ms(task["createdAt"])
        # Screens record minutes; the actual creation second within that minute is kept.
        if complete and ms(actual) < created - 60000:
            raise Refused("Completion cannot be earlier than this follow-up was created.")
        completed_at = task["createdAt"] if complete and ms(actual) < created else actual
        question_answered(self.ws, task, self.actor, reason, status, completed_at)
        self.check([task])
        if status == "completed" and task.get("firstMissedAt") and ms(completed_at) <= ms(task["firstMissedAt"]):
            self.event(task, "Provisional missed deadline corrected", deadline=task["firstMissedAt"], actualCompletion=completed_at, reason=reason)
            task["firstMissedAt"] = task["ownerAtFirstMiss"] = None
        task.update(status=status, completedAt=completed_at if status == "completed" else None, cancelledAt=self.now if status == "cancelled" else None, completionRecordedAt=self.now, outcome=reason)
        self.event(task, status, reason=reason, occurredAt=completed_at)
        self.sync(task["ticketId"])

    def finish_source(self, source_type, source_id, reason, status="completed"):
        for task in self.ws.tasks.where(sourceType=source_type, sourceId=source_id, status="open"):
            self.finish(task, reason, status)

    def revise(self, task, *, owner_id, due_at, reason):
        ws = self.ws
        if task["step"] == "verify-payment":
            raise Refused("The urgent Finance check keeps its original deadline and is routed to eligible Finance staff.")
        if task["step"] == "email-escalation":
            raise Refused("The escalation stays on its original deadline. An eligible manager can record a decision directly in Email conversation.")
        if task["status"] != "open":
            raise Refused("This task is already completed.")
        if not written(reason):
            raise Refused("Record why ownership or the deadline changed.")
        if task["sourceType"] == "ticket" and task.get("ticketId"):
            assert_commitment_editor(ws.tickets.get(task["ticketId"]), self.actor)
        at, now = stamp(due_at), ms(self.now)
        same_minute = ms(at) is not None and ms(at) // 60000 == ms(task["dueAt"]) // 60000
        if ms(at) is None or not same_minute and ms(at) <= now:
            raise Refused("A changed deadline must be in the future. Keep the existing time for an owner-only handover.")
        if same_minute:
            at = task["dueAt"]
        review = ws.reviews.get(task["sourceId"]) if task["sourceType"] == "review" and task["step"] == "stop-invitation" else None
        stop_check = (review or {}).get("stopCheck")
        if stop_check and ms(at) > ms(task["originalDueAt"]):
            raise Refused("Keep the opt-out deadline or choose an earlier check. Escalate if the provider has not confirmed.")
        dispute = ws.disputes.get(task["sourceId"]) if task["sourceType"] == "dispute" else None
        before = {"ownerId": task["ownerId"], "dueAt": task["dueAt"], "remindAt": task["remindAt"]}
        tracked = task.get("questionId") and task.get("caseDueAt")
        # After a miss the next promise is a recovery. Before a miss nothing may extend the earlier target.
        recovery = at if tracked and not same_minute and (task.get("firstMissedAt") or ms(task["dueAt"]) < now) else ""
        if tracked and ms(at) > ms(task["dueAt"]) and not recovery:
            raise Refused("Keep the earlier question or case deadline. Choose an earlier time if the customer needs one.")
        if recovery:
            at = task["dueAt"]
        reminder = self.now if tracked and owner_id != task["ownerId"] and ms(at) < now else task["remindAt"] if same_minute or recovery else future(-1, at)
        question_revised(ws, task, self.actor, owner_id, at, reason)
        self.check([task])
        if recovery:
            question = next(q for q in ws.tickets.get(task["ticketId"])["questions"] if q["id"] == task["questionId"])
            self.event(task, "Recovery agreed", ownerId=owner_id, deadline=task["firstMissedAt"], recoveryDueAt=recovery, reason=reason)
            question["history"].append({"at": self.now, "actorId": self.actor["id"], "action": "Recovery agreed", "reason": reason, "dueAt": recovery})
            task["recoveryDueAt"] = question["recoveryDueAt"] = recovery
        self.event(task, "Reassigned / rescheduled", before=before, after={"ownerId": owner_id, "dueAt": at, "remindAt": reminder}, reason=reason)
        task.update(ownerId=owner_id, dueAt=at, remindAt=reminder)
        if stop_check:
            stop_check.update(ownerId=owner_id, dueAt=at)
        if dispute and (dispute.get("ownerId") != owner_id or not same_minute):
            next_check = (dispute.get("nextCheck") or reminder) if task["step"] == "evidence" else at
            keys = ("ownerId", "due", "nextCheck", "providerDeadline")
            previous = {k: dispute[k] for k in keys if k in dispute}
            dispute.update(ownerId=owner_id, owner=self.owner(owner_id), due=at, nextCheck=next_check, updatedAt=self.now, version=(dispute.get("version") or 1) + 1)
            dispute.setdefault("history", []).append({"action": "Dispute follow-up reassigned or rescheduled", "actorId": self.actor["id"], "actor": self.actor["name"], "at": self.now, "recordedAt": self.now,
                                                      "occurredAt": self.now, "before": previous, "after": {k: dispute[k] for k in keys if k in dispute}, "notes": reason})
        self.sync(task["ticketId"])

    def snooze(self, task, minutes):
        if task["step"] == "verify-payment":
            raise Refused("Keep the Finance alert active until verified.")
        if task["step"] == "email-escalation":
            raise Refused("Escalation reminders stay active until manager review.")
        if task["status"] != "open":
            raise Refused("This task is no longer open.")
        self.check([task])
        task["remindAt"] = from_ms(ms(self.now) + round(minutes * 60000))
        self.event(task, "Reminder snoozed", remindAt=task["remindAt"], dueAt=task["dueAt"])

    def reminders(self, owner_id):
        return [t for t in self.open() if t["ownerId"] == owner_id and ms(t["remindAt"]) <= ms(self.now)]

    def missed(self, start, end):
        self.check(self.ws.tasks.where(status="open"))
        return [t for t in self.ws.tasks if t["coverage"] == "complete" and t.get("firstMissedAt") and start <= ist_date(t["firstMissedAt"]) <= end]

    def sync(self, ticket_id):
        """Bring the ticket and its linked records in line with their open follow-ups."""
        ws, ticket = self.ws, self.ws.tickets.get(ticket_id)
        if not ticket:
            return
        tasks = ws.tasks.where(ticketId=ticket_id, status="open")
        following = min(tasks, key=lambda t: ms(t["dueAt"]), default=None)
        more = f" (+{len(tasks) - 1} more)" if len(tasks) > 1 else ""
        ticket["nextAction"] = following["title"] + more if following else "No open follow-up — review resolution"
        ticket["taskOwner"] = self.owner(following["ownerId"]) if following else "—"
        ticket["due"] = following["dueAt"] if following else None
        source = {}
        for task in tasks:
            source.setdefault((task["sourceType"], task["sourceId"]), task)
        returns = ws.returns.where(ticketId=ticket_id)
        for kind, records in (("request", ws.requests.where(ticketId=ticket_id)), ("return", returns), ("waiver", [w for r in returns for w in r.get("waivers") or []]), ("dispute", ws.disputes.where(ticketId=ticket_id))):
            for record in records:
                task = source.get((kind, record["id"]))
                if task:
                    record.update(ownerId=task["ownerId"], due=task["dueAt"])
                if record.get("ownerId"):
                    record["owner"] = self.owner(record["ownerId"])
        for refund in ws.refunds.where(ticketId=ticket_id):
            task = next((t for t in tasks if t["sourceType"] == "refund" and t["step"] == "reconcile" and t["sourceId"] == refund["id"]), None)
            if task and refund.get("attempt"):
                # The current attempt is also the matching row of the refund's attempt list.
                for attempt in (refund["attempt"], *(a for a in refund.get("attempts") or [] if a["id"] == refund["attempt"]["id"])):
                    attempt.update(ownerId=task["ownerId"], owner=self.owner(task["ownerId"]), due=task["dueAt"])

    def sweep(self):
        """Every passed deadline and every ticket summary. Used by the scheduled check."""
        self.check(self.ws.tasks.where(status="open"))
        for ticket in self.ws.tickets:
            self.sync(ticket["id"])
