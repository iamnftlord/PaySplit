"""Tests for system health, readiness, security headers, and app factory."""

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import app, create_app

client = TestClient(app)


def test_health_returns_ok_and_security_headers() -> None:
    response = client.get("/health", headers={"X-Request-ID": "req-test-123"})
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}
    assert response.headers["X-Request-ID"] == "req-test-123"
    assert response.headers["X-Content-Type-Options"] == "nosniff"
    assert response.headers["X-Frame-Options"] == "DENY"
    assert response.headers["Cache-Control"] == "no-store"


def test_readiness_returns_ok_when_db_available(monkeypatch) -> None:
    monkeypatch.setattr("app.main.check_db_connection", lambda: True)
    response = client.get("/health/ready")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "database": "ok"}


def test_readiness_returns_503_when_db_unavailable(monkeypatch) -> None:
    monkeypatch.setattr("app.main.check_db_connection", lambda: False)
    response = client.get("/health/ready")
    assert response.status_code == 503
    assert response.json() == {"status": "error", "database": "unavailable"}


def test_production_app_disables_openapi_docs() -> None:
    prod_settings = Settings(
        app_env="production",
        app_name="PaySplit",
        log_level="INFO",
        database_url="postgresql+psycopg2://user:pass@localhost:5432/paysplit",
        payment_provider="mock",
        kyc_provider="mock",
        mock_webhook_secret="secret",
        cors_origins=("https://app.paysplit.example",),
        feature_wallet_to_salary_transfer=False,
    )
    prod_app = create_app(prod_settings)
    assert prod_app.docs_url is None
    assert prod_app.redoc_url is None
