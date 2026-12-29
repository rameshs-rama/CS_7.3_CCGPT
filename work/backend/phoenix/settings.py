"""Runtime configuration. Everything defaults to loopback services and synthetic data."""
from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT = Path(__file__).resolve().parents[2]  # work/


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="PHOENIX_", env_file=str(ROOT / ".env"), extra="ignore")

    # desk: real sign-in only. demo: adds the approved role selector. test: adds the clock control.
    mode: str = "desk"
    database_url: str = "postgresql+psycopg://phoenix_app:phoenix_app_local@127.0.0.1:55432/phoenix"
    owner_url: str = "postgresql+psycopg://phoenix_owner:phoenix_owner_local@127.0.0.1:55432/phoenix"
    redis_url: str = "redis://127.0.0.1:56379/0"
    var_dir: Path = ROOT / "var"
    seed_file: Path = ROOT / "backend" / "seed" / "reference-state.json"
    session_idle_minutes: int = 60
    session_absolute_hours: int = 12
    step_up_minutes: int = 15
    login_attempts: int = 5
    login_window_seconds: int = 900
    cookie_secure: bool = False  # loopback http only; must be true behind TLS
    export_ttl_minutes: int = 60

    @property
    def demo(self) -> bool:
        return self.mode == "demo"

    @property
    def test(self) -> bool:
        return self.mode == "test"


@lru_cache
def get_settings() -> Settings:
    s = Settings()
    if s.mode not in {"desk", "demo", "test"}:
        raise ValueError("PHOENIX_MODE must be desk, demo or test")
    return s
