import logging
import logging.config

from uvicorn.config import LOGGING_CONFIG

from ku_spot_ai.main import HealthzAccessFilter, build_log_config


def _access_record(method: str, path: str, status: int | str | None) -> logging.LogRecord:
    return logging.LogRecord(
        name="uvicorn.access",
        level=logging.INFO,
        pathname=__file__,
        lineno=1,
        msg='%s - "%s %s HTTP/%s" %d',
        args=("127.0.0.1:50000", method, path, "1.1", status),
        exc_info=None,
    )


def test_healthz_access_filter_suppresses_successful_probes() -> None:
    log_filter = HealthzAccessFilter()

    assert log_filter.filter(_access_record("GET", "/healthz", 200)) is False
    assert log_filter.filter(_access_record("GET", "/healthz?probe=1", 200)) is False
    assert log_filter.filter(_access_record("GET", "/healthz", "200")) is False


def test_healthz_access_filter_keeps_failures_and_other_routes() -> None:
    log_filter = HealthzAccessFilter()

    assert log_filter.filter(_access_record("POST", "/healthz", 405)) is True
    assert log_filter.filter(_access_record("GET", "/healthz", 500)) is True
    assert log_filter.filter(_access_record("POST", "/v1/triage/analyze", 200)) is True
    assert log_filter.filter(_access_record("GET", "/healthz", "unknown")) is True
    assert log_filter.filter(_access_record("GET", "/healthz", None)) is True

    non_access_record = logging.LogRecord(
        name="uvicorn.access",
        level=logging.INFO,
        pathname=__file__,
        lineno=1,
        msg="plain message",
        args=(),
        exc_info=None,
    )
    assert log_filter.filter(non_access_record) is True


def test_build_log_config_installs_filter_without_mutating_uvicorn_defaults() -> None:
    config = build_log_config()

    assert "exclude_healthz" not in LOGGING_CONFIG.get("filters", {})
    assert "exclude_healthz" in config["filters"]
    assert "exclude_healthz" in config["loggers"]["uvicorn.access"]["filters"]

    logging.config.dictConfig(config)
    access_logger = logging.getLogger("uvicorn.access")
    assert any(isinstance(f, HealthzAccessFilter) for f in access_logger.filters)
