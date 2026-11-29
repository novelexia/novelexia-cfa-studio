"""Command-line application startup and explicit first-administrator bootstrap."""
import argparse
import ipaddress
import os

import uvicorn

from .auth import bootstrap_admin, cookie_secure, public_origin
from .config import load_environment
from .storage import init_db


def check_binding(host: str) -> None:
    try:
        local = ipaddress.ip_address(host).is_loopback
    except ValueError:
        local = host.lower() == "localhost"
    if not local and (not cookie_secure() or not public_origin().startswith("https://")):
        raise ValueError("An external listener requires an HTTPS CFA_PUBLIC_ORIGIN and secure session cookies. Terminate TLS at the trusted reverse proxy.")


def main():
    load_environment()
    parser = argparse.ArgumentParser(description="Novelexia CFA Studio application")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=int(os.environ.get("PORT", "8000")))
    parser.add_argument("--bootstrap-admin", action="store_true", help="Ensure the first administrator exists, then exit.")
    arguments = parser.parse_args()
    init_db()
    if arguments.bootstrap_admin:
        email, password = os.environ.get("CFA_ADMIN_EMAIL", ""), os.environ.get("CFA_ADMIN_PASSWORD", "")
        try:
            user = bootstrap_admin(email, password, os.environ.get("CFA_ADMIN_NAME", "Administration Novelexia"))
        except ValueError as error:
            parser.error(str(error))
        if user is None:
            print("An active administrator already exists. Bootstrap skipped.")
        else:
            print("First administrator created for " + user["email"] + ". Remove CFA_ADMIN_PASSWORD from the environment after initialization.")
        return
    try:
        check_binding(arguments.host)
    except ValueError as error:
        parser.error(str(error))
    uvicorn.run("backend.app:app", host=arguments.host, port=arguments.port, access_log=False)


if __name__ == "__main__":
    main()
