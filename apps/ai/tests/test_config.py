import pytest

from ku_spot_ai.config import DEFAULT_MAX_REQUEST_BODY_BYTES, Settings


@pytest.fixture(autouse=True)
def clean_settings_env(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in (
        "AI_PORT",
        "AI_PROVIDER",
        "GEMINI_API_KEY",
        "GEMINI_MODEL",
        "GEMINI_EMBEDDING_MODEL",
        "GEMINI_EMBEDDING_DIMENSIONS",
        "AI_TIMEOUT_SECONDS",
        "AI_CLIENT_API_KEYS",
        "AI_ALLOW_ANONYMOUS",
        "AI_MAX_REQUEST_BODY_BYTES",
        "AI_ENABLE_DOCS",
    ):
        monkeypatch.delenv(name, raising=False)


def test_load_defaults() -> None:
    assert Settings.load() == Settings(port=8000)
    assert Settings.load().max_request_body_bytes == DEFAULT_MAX_REQUEST_BODY_BYTES


def test_load_overrides(monkeypatch: pytest.MonkeyPatch) -> None:
    overrides = {
        "AI_PORT": "65535",
        "AI_PROVIDER": " GEMINI ",
        "GEMINI_API_KEY": " fixture-key ",
        "GEMINI_MODEL": " custom-model ",
        "GEMINI_EMBEDDING_MODEL": " custom-embedding ",
        "GEMINI_EMBEDDING_DIMENSIONS": "3072",
        "AI_TIMEOUT_SECONDS": "0.5",
        "AI_CLIENT_API_KEYS": " client-one, ,client-two ",
        "AI_ALLOW_ANONYMOUS": " YeS ",
        "AI_MAX_REQUEST_BODY_BYTES": "1",
        "AI_ENABLE_DOCS": "off",
    }
    for name, value in overrides.items():
        monkeypatch.setenv(name, value)

    assert Settings.load() == Settings(
        port=65535,
        provider="gemini",
        gemini_api_key="fixture-key",
        gemini_model="custom-model",
        gemini_embedding_model="custom-embedding",
        gemini_embedding_dimensions=3072,
        timeout_seconds=0.5,
        client_api_keys=("client-one", "client-two"),
        allow_anonymous=True,
        max_request_body_bytes=1,
        enable_docs=False,
    )


def test_configured_provider_requires_client_keys(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("GEMINI_API_KEY", "fixture-key")
    with pytest.raises(ValueError, match="AI_CLIENT_API_KEYS must be set"):
        Settings.load()

    monkeypatch.setenv("AI_ALLOW_ANONYMOUS", "on")
    assert Settings.load().allow_anonymous


@pytest.mark.parametrize(
    ("name", "value"),
    [
        ("AI_PORT", "abc"),
        ("AI_PORT", "65536"),
        ("AI_TIMEOUT_SECONDS", "abc"),
        ("AI_TIMEOUT_SECONDS", "nan"),
        ("AI_TIMEOUT_SECONDS", "0"),
        ("GEMINI_EMBEDDING_DIMENSIONS", "1.5"),
        ("GEMINI_EMBEDDING_DIMENSIONS", "0"),
        ("AI_MAX_REQUEST_BODY_BYTES", "abc"),
        ("AI_MAX_REQUEST_BODY_BYTES", "0"),
        ("AI_CLIENT_API_KEYS", "ไม่ใช่ ASCII"),
    ],
)
def test_load_rejects_invalid_values(
    monkeypatch: pytest.MonkeyPatch, name: str, value: str
) -> None:
    monkeypatch.setenv(name, value)
    with pytest.raises(ValueError, match=name):
        Settings.load()


@pytest.mark.parametrize(("value", "docs"), [(" ", True), ("invalid", False)])
def test_load_boolean_defaults_and_unrecognized_values(
    monkeypatch: pytest.MonkeyPatch, value: str, docs: bool
) -> None:
    monkeypatch.setenv("AI_ENABLE_DOCS", value)
    monkeypatch.setenv("AI_ALLOW_ANONYMOUS", value)
    assert Settings.load().enable_docs is docs
    assert not Settings.load().allow_anonymous
