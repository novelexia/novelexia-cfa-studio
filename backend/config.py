"""Load native startup configuration relative to the application installation."""
from pathlib import Path

from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent


def load_environment() -> None:
    for directory in (BACKEND_DIR, BACKEND_DIR.parent):
        load_dotenv(directory / ".env", override=False, encoding="utf-8")
