"""Phoenix support desk API."""
import logging
import uuid
from importlib import import_module
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy.exc import DataError, OperationalError
from starlette.exceptions import HTTPException

from . import __version__, cache
from .database import engine
from .errors import Refused
from .settings import get_settings

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
log = logging.getLogger("phoenix")
settings = get_settings()
app = FastAPI(title="Phoenix Gravity support desk", version=__version__, docs_url="/v1/docs", openapi_url="/v1/openapi.json", redoc_url=None,
              redirect_slashes=False)  # an unknown address is answered, never sent elsewhere


@app.middleware("http")
async def correlate(request: Request, call_next):
    supplied = request.headers.get("x-correlation-id", "")
    request.state.correlation_id = supplied if supplied.replace("-", "").isalnum() and len(supplied) <= 64 else str(uuid.uuid4())
    response = await call_next(request)
    response.headers["X-Correlation-Id"] = request.state.correlation_id
    if getattr(request.state, "person", None):
        response.headers["X-Person"] = request.state.person  # whose answer this is: another tab may have let someone else in
    if request.url.path.startswith("/v1/") and "cache-control" not in response.headers:
        response.headers["Cache-Control"] = "no-store"
    return response


@app.exception_handler(Refused)
async def refused(request: Request, error: Refused):
    return JSONResponse({"error": {"code": error.code, "message": error.message, **({"details": error.details} if error.details else {})},
                         "correlationId": request.state.correlation_id}, status_code=error.status)


@app.exception_handler(HTTPException)
async def no_such_address(request: Request, error: HTTPException):
    message = "Nothing was found at this address." if error.status_code == 404 else "This request is not available."
    return JSONResponse({"error": {"code": "not_found" if error.status_code == 404 else "invalid_request", "message": message}, "correlationId": request.state.correlation_id}, status_code=error.status_code, headers=error.headers)


@app.exception_handler(RequestValidationError)
async def invalid(request: Request, error: RequestValidationError):
    fields = [{"field": ".".join(str(p) for p in e["loc"][1:]), "message": e["msg"]} for e in error.errors()]
    return JSONResponse({"error": {"code": "invalid_request", "message": "Check the highlighted fields and try again.", "details": {"fields": fields}},
                         "correlationId": request.state.correlation_id}, status_code=422)


@app.exception_handler(OperationalError)
async def unavailable(request: Request, error: OperationalError):
    log.error("Database unavailable: %s", type(error.orig).__name__)
    return JSONResponse({"error": {"code": "unavailable", "message": "The desk cannot reach its database. Your work was not saved. Try again shortly."},
                         "correlationId": request.state.correlation_id}, status_code=503)


@app.exception_handler(DataError)
@app.exception_handler(UnicodeEncodeError)
async def unreadable(request: Request, error: Exception):
    """Text PostgreSQL cannot store, such as a NUL character or half of an emoji."""
    return JSONResponse({"error": {"code": "invalid_text", "message": "The entry contains characters that cannot be saved. Remove them and try again."},
                         "correlationId": request.state.correlation_id}, status_code=422)


@app.get("/v1/health")
def health():
    with engine().connect() as conn:
        conn.exec_driver_sql("SELECT 1")
    return {"status": "ok", "version": __version__, "mode": settings.mode, "cache": "ok" if cache.healthy() else "degraded"}


# Every module router in phoenix/api named m*.py or listed here is mounted under /v1.
for path in sorted(Path(__file__).parent.joinpath("api").glob("*.py")):
    if path.stem in ("__init__", "http", "filters") or path.stem == "test_control" and not settings.test or path.stem == "demo" and not settings.demo:
        continue
    app.include_router(import_module(f"phoenix.api.{path.stem}").router, prefix="/v1")
