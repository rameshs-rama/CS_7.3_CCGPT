"""Sign-in, sign-out, password confirmation."""
from fastapi import APIRouter, Request, Response
from pydantic import BaseModel, Field

from .. import auth
from ..settings import get_settings
from .http import Session, client_label

router = APIRouter(tags=["session"])


class SignIn(BaseModel):
    email: str = Field(max_length=254)
    password: str = Field(max_length=200)


class Password(BaseModel):
    password: str = Field(max_length=200)


def set_cookie(response: Response, token: str):
    s = get_settings()
    response.set_cookie(auth.COOKIE, token, httponly=True, samesite="strict", secure=s.cookie_secure, path="/", max_age=s.session_absolute_hours * 3600)


@router.post("/session")
def sign_in(body: SignIn, request: Request, response: Response):
    token, csrf, user_id = auth.sign_in(body.email, body.password, request.client.host if request.client else "", client_label(request))
    set_cookie(response, token)
    return {"userId": user_id, "csrfToken": csrf}


@router.get("/session")
def current(session=Session):
    return {"userId": session["user_id"], "csrfToken": session["csrf_token"], "expiresAt": session["expires_at"], "mode": get_settings().mode}


@router.delete("/session")
def sign_out(response: Response, session=Session):
    auth.sign_out(session)
    response.delete_cookie(auth.COOKIE, path="/")
    return {"signedOut": True}


@router.post("/session/step-up")
def step_up(body: Password, session=Session):
    auth.step_up(session, body.password)
    return {"confirmed": True}
