"""How the revisions of one service request relate. A request points back with previousId and forward with supersededBy."""


def newest(ws, request):
    """The last change made after this revision, or the revision itself."""
    seen = set()
    while request.get("supersededBy") and request["id"] not in seen:
        seen.add(request["id"])
        request = ws.requests.get(request["supersededBy"]) or {}
    return request


def current(ws, request):
    """The revision that counts today. After a rejected change that is the approved scope it went back to."""
    seen = set()
    while request["id"] not in seen:
        seen.add(request["id"])
        request = ws.requests.get(request.get("supersededBy") or request.get("restoredRequestId")) or request
    return request


def replaced(ws, request):
    """A later revision was approved, so this one never comes back, whatever happens to the changes after that."""
    seen = set()
    while request.get("supersededBy") and request["id"] not in seen:
        seen.add(request["id"])
        request = ws.requests.get(request["supersededBy"]) or {}
        if request.get("status") == "Approved":
            return True
    return False


def under_review(ws, request):
    """A change to this request is still undecided. If it is rejected this revision is back in force."""
    if not request.get("supersededBy") or replaced(ws, request):
        return False
    last = newest(ws, request)
    return bool(last) and not last.get("final") and last["status"] != "Rejected"


def family(ws, request):
    """Every revision of this request, side branches included."""
    root, seen = request, {request.get("id")}
    while (older := ws.requests.get(root.get("previousId"))) and older["id"] not in seen:
        seen.add(older["id"])
        root = older
    found, ids = [root], {root.get("id")}
    for q in found:
        for later in ws.requests.where(previousId=q["id"]) if q.get("id") else ():
            if later["id"] not in ids:
                ids.add(later["id"])
                found.append(later)
    return found if any(q is request or q.get("id") == request.get("id") for q in found) else [*found, request]


def up_to(ws, request):
    """This revision and every one made before it, rejected changes included."""
    place = ws.requests.place(request) if request.get("id") else None
    return [q for q in family(ws, request) if q is request or q.get("id") and (place is None or (ws.requests.place(q) or float("inf")) <= place)]


def _alternatives(q):
    """Every return ever named for a cancellation that came too late."""
    named = [(q.get("execution") or {}).get("alternativeRequestId"), *(h.get("alternativeRequestId") for h in q.get("executionHistory") or [])]
    return {i for i in named if i} if q["kind"] == "Cancellation" else set()


def same_service(ws, request):
    """Every request about the same goods: all revisions, and a late cancellation with the return that took its place. One refund covers them."""
    found, waiting = {}, [request]
    on_ticket = ws.requests.where(ticketId=request["ticketId"])
    while waiting:
        for q in family(ws, waiting.pop()):
            if q["id"] not in found:
                found[q["id"]] = q
                waiting += [other for other in on_ticket if other["id"] not in found and (other["id"] in _alternatives(q) or q["id"] in _alternatives(other))]
    return found


def alternatives(ws, cancellation):
    return [q for i in sorted(_alternatives(cancellation)) if (q := ws.requests.get(i))]
