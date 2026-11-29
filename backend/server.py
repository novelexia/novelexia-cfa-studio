"""Safe command-line entry point for local or authenticated service operation."""
import argparse
import ipaddress
import os

import uvicorn


def check_binding(host: str) -> None:
    try:
        local = ipaddress.ip_address(host).is_loopback
    except ValueError:
        local = host.lower() == "localhost"
    if not local and len(os.environ.get("CFA_BACKEND_TOKEN", "")) < 32:
        raise ValueError("An external listener requires CFA_BACKEND_TOKEN with at least 32 characters.")


def main():
    parser = argparse.ArgumentParser(description="Novelexia native geometry service")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=int(os.environ.get("PORT", "8000")))
    arguments = parser.parse_args()
    try:
        check_binding(arguments.host)
    except ValueError as error:
        parser.error(str(error))
    uvicorn.run("backend.app:app", host=arguments.host, port=arguments.port, access_log=False)


if __name__ == "__main__":
    main()
