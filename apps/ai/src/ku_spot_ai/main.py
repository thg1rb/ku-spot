import argparse
import copy
import logging
from typing import Any

import uvicorn
from uvicorn.config import LOGGING_CONFIG

from ku_spot_ai.bootstrap import create_app
from ku_spot_ai.config import Settings


class HealthzAccessFilter(logging.Filter):
    """Suppress successful /healthz probe lines from Uvicorn access logs."""

    def filter(self, record: logging.LogRecord) -> bool:
        args = record.args
        if isinstance(args, tuple) and len(args) >= 5:
            path = str(args[2]).split("?", 1)[0]
            status = args[4]
            if not isinstance(status, (int, float, str, bytes, bytearray)):
                return True
            try:
                status_code = int(status)
            except TypeError, ValueError:
                return True
            if path == "/healthz" and status_code < 400:
                return False
        return True


def build_log_config() -> dict[str, Any]:
    config = copy.deepcopy(LOGGING_CONFIG)
    config.setdefault("filters", {})["exclude_healthz"] = {
        "()": "ku_spot_ai.main.HealthzAccessFilter",
    }
    config["loggers"]["uvicorn.access"].setdefault("filters", []).append("exclude_healthz")
    return config


def app_factory():
    return create_app(Settings.load())


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--reload", action="store_true")
    args = parser.parse_args()
    uvicorn.run(
        "ku_spot_ai.main:app_factory",
        factory=True,
        # Compose publishes the container listener on host loopback only.
        host="0.0.0.0",  # noqa: S104
        port=Settings.load().port,
        reload=args.reload,
        reload_dirs=["src"] if args.reload else None,
        timeout_graceful_shutdown=8,
        log_config=build_log_config(),
    )


if __name__ == "__main__":
    main()
