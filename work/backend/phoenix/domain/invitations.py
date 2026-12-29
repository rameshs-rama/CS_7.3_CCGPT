"""Review invitations react to a reopened ticket or a new reply (reference: reviews-v7.js pauseReopenedReviews).

Only a local invitation can be paused. A submitted one is flagged for a manual provider check.
"""
from .access import terminal
from .concerns import incoming
from .markets import service_log

SUBMITTED = ("Submitted to Judge.me (demo)", "Invitation recorded (demo)", "Submission outcome unknown")


def reply_needs_review(ws, ticket):
    email = (ticket or {}).get("email") or {}
    return bool(email.get("needsReview") or email.get("unread") or email.get("replyAttention") or ticket and any(m.get("unread") for m in incoming(ws, ticket["id"])))


def invitation_log(ws, ticket, user, review, text):
    review.setdefault("history", []).append({"at": ws.now, "actorId": user["id"] if user else "system", "actor": user["name"] if user else "Review workflow (demo)", "status": review["status"], "text": text})
    service_log(ws, ticket, user, "Review invitation", text)


def pause_reviews(ws, ticket):
    closed = terminal(ticket)
    if closed and not reply_needs_review(ws, ticket):
        return
    reason = "a customer reply needs review" if closed else "the ticket reopened"
    for r in ws.reviews.where(ticketId=ticket["id"]):
        if r["status"] == "Queued locally":
            r.update(status="Paused for customer reply" if closed else "Paused after reopen", pauseReason=reason, pausedAt=ws.now)
            invitation_log(ws, ticket, None, r, f"Local invitation paused because {reason}. No provider cancellation is claimed.")
        elif r["status"] in SUBMITTED and not r.get("vendorCheckRequired") and (r.get("stopCheck") or {}).get("status") != "Confirmed":
            r["vendorCheckRequired"] = True
            invitation_log(ws, ticket, None, r, f"Review needed after submission (demo): {reason}. Check the provider manually; no request was recalled.")
