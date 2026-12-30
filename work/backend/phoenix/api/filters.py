"""The report filters that also narrow the ticket list and the missed follow-ups opened from a report."""
from fastapi import Depends, Query

from ..domain import insights
from ..domain.catalog import query_types
from ..errors import Refused
from ..js import ms

NAMES = ("queryTypeId", "parentId", "childId", "categoryId", "productId", "channel", "country", "brand")


def ticket_filters(queryTypeId: str = Query("", max_length=60), parentId: str = Query("", max_length=60), childId: str = Query("", max_length=60), categoryId: str = Query("", max_length=60), productId: str = Query("", max_length=60),
                   channel: str = Query("", max_length=200), country: str = Query("", max_length=60), brand: str = Query("", max_length=120)):
    chosen = zip(NAMES, (queryTypeId, parentId, childId, categoryId, productId, channel, country, brand), strict=True)
    return {k: v for k, v in chosen if v}


def described(ws, f, *more):
    """The filters in words, for the screen and the file."""
    node = lambda i: (ws.category_nodes.get(i) or {}).get("name") or ("Needs classification" if i == "unclassified" else i)  # noqa: E731
    parts = [f.get("country") or "All countries", f.get("channel") or "All channels", (query_types(ws).get(f.get("queryTypeId")) or {}).get("name"), f.get("parentId") and node(f["parentId"]),
             (f.get("childId") or f.get("categoryId")) and node(f.get("childId") or f["categoryId"]), (ws.products.get(f.get("productId")) or {}).get("name") if f.get("productId") else "", *more]
    return " · ".join(p for p in parts if p)


def created_within(start, end):
    """Whole days in IST, as a test on a ticket. Either side may be left open."""
    first = insights.date_range(start, start)["start"] if start else None
    last = insights.date_range(end, end)["end"] if end else None
    if first is not None and last is not None and last <= first:
        raise Refused("The To date must be on or after the From date.")

    def kept(ticket):
        at = ms(ticket.get("created"))
        return first is None and last is None or at is not None and (first is None or at >= first) and (last is None or at < last)
    return kept


def period_words(start, end):
    return f"{start or 'Any'} to {end or 'today'} IST" if start or end else ""


Filters = Depends(ticket_filters)
