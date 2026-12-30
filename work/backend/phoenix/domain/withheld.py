"""Who may read which payment evidence. The Finance pages, their search and the search behind a download all look at the same view."""
from ..js import pick
from . import disputes
from .access import can, manager_may_decide

WITHHELD = "Kept with Finance"


def works_with_payment(ws, user, ticket):
    """Works with this payment: Finance, dispute staff, or a manager who decides for this market."""
    return bool(ticket) and (can(ws, user, "finance") or can(ws, user, "dispute") or manager_may_decide(user, ticket))


_SOURCE = ("proposedBalance", "authorization", "sharedOrderBalance", "orderLedger")


def shown_refund(ws, user, r):
    """The record as this person may read it. Finance's receipt evidence can name the payment itself."""
    if works_with_payment(ws, user, ws.tickets.get(r["ticketId"])):
        return r
    bare = lambda x: {k: v for k, v in x.items() if k not in _SOURCE} if isinstance(x, dict) else x  # noqa: E731
    before = lambda x: {**bare(x), **({"before": bare(x["before"])} if "before" in x else {})}  # noqa: E731
    out = bare(r)
    if r.get("amendment"):
        out["amendment"] = before(r["amendment"])
    out["history"] = [{**{k: v for k, v in h.items() if k != "balance"}, "evidence": WITHHELD} if h.get("balance") else {**before(h), **({"proposal": pick(h["proposal"], ("revision", "reason", "evidence"))} if h.get("proposal") else {})}
                      for h in r.get("history") or []]
    return out


def shown_dispute(ws, user, d):
    if works_with_payment(ws, user, ws.tickets.get(d["ticketId"])):
        return d
    words = disputes.private_words(ws, d)
    # Notes and proof that name the payment are withheld wherever they were repeated. Every entry also holds copies of the evidence before and after it.
    clean = lambda x: {**{k: v for k, v in x.items() if k not in ("before", "after")}, **{k: WITHHELD for k in ("notes", "proof", "eventId") if disputes.repeats_private(x.get(k), words)}}  # noqa: E731
    out = {k: v for k, v in clean(d).items() if k not in ("paymentReference", "providerPaymentId")}
    if any(disputes.repeats_private(x, words) for x in d.get("submissionIds") or []):
        out["submissionIds"] = []
    return {**out, "history": [clean(h) for h in d.get("history") or []]}
