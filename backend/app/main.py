"""FastAPI entrypoint and application factory for the PaySplit backend."""

from __future__ import annotations

import logging
import time
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, Response, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.routes.admin import router as admin_router
from app.api.routes.auth import router as auth_router
from app.api.routes.beneficiaries import banks_router
from app.api.routes.beneficiaries import router as beneficiaries_router
from app.api.routes.kyc import router as kyc_router
from app.api.routes.mock_resend import router as mock_resend_router
from app.api.routes.mock_termii import router as mock_termii_router
from app.api.routes.profile import router as profile_router
from app.api.routes.reporting import (
    dashboard_router,
    statements_router,
    transactions_router,
)
from app.api.routes.salary import router as salary_router
from app.api.routes.salary import webhooks_router as payment_webhooks_router
from app.api.routes.settings import notifications_router, settings_router
from app.api.routes.split_executions import router as split_executions_router
from app.api.routes.split_rules import router as split_rules_router
from app.api.routes.wallets import router as wallets_router
from app.core.config import Settings, get_settings
from app.core.database import check_db_connection, dispose_engine
from app.core.logging import configure_logging, request_id_ctx

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    """Manage startup and shutdown lifecycle hooks."""
    settings: Settings = app.state.settings
    configure_logging(settings.log_level)
    logger.info(
        "Starting %s backend (env=%s, payment_provider=%s)",
        settings.app_name,
        settings.app_env,
        settings.payment_provider,
    )
    try:
        yield
    finally:
        dispose_engine()
        logger.info("Shutdown complete; database engine disposed.")


def create_app(settings: Settings | None = None) -> FastAPI:
    """Create and configure the FastAPI application instance."""
    resolved_settings = settings or get_settings()

    application = FastAPI(
        title=resolved_settings.app_name,
        version="0.1.0",
        docs_url=None if resolved_settings.is_production else "/docs",
        redoc_url=None if resolved_settings.is_production else "/redoc",
        lifespan=lifespan,
    )
    application.state.settings = resolved_settings

    application.add_middleware(
        CORSMiddleware,
        allow_origins=list(resolved_settings.cors_origins),
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "X-Request-ID", "Idempotency-Key"],
        expose_headers=["X-Request-ID"],
    )

    @application.middleware("http")
    async def request_context_and_security_headers(
        request: Request,
        call_next,
    ) -> Response:
        incoming_id = request.headers.get("X-Request-ID", "").strip()
        request_id = incoming_id[:64] if incoming_id else str(uuid.uuid4())
        token = request_id_ctx.set(request_id)
        started_at = time.perf_counter()
        response: Response | None = None
        try:
            response = await call_next(request)
            return response
        finally:
            duration_ms = (time.perf_counter() - started_at) * 1000
            if response is not None:
                response.headers["X-Request-ID"] = request_id
                response.headers["X-Content-Type-Options"] = "nosniff"
                response.headers["X-Frame-Options"] = "DENY"
                response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
                response.headers["Cache-Control"] = "no-store"
                logger.info(
                    "%s %s -> %s (%.2fms)",
                    request.method,
                    request.url.path,
                    response.status_code,
                    duration_ms,
                )
            request_id_ctx.reset(token)

    @application.exception_handler(Exception)
    async def unhandled_exception_handler(
        request: Request, exc: Exception
    ) -> JSONResponse:
        request_id = request_id_ctx.get()
        logger.exception("Unhandled error on %s %s", request.method, request.url.path)
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content={"detail": "Internal server error", "request_id": request_id},
        )

    @application.get("/health", tags=["system"])
    def health_check() -> dict[str, str]:
        """Liveness probe returning basic service status."""
        return {"status": "ok"}

    @application.get("/health/ready", tags=["system"])
    def readiness_check() -> JSONResponse:
        """Readiness probe verifying database connectivity."""
        if check_db_connection():
            return JSONResponse(
                status_code=status.HTTP_200_OK,
                content={"status": "ok", "database": "ok"},
            )
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content={"status": "error", "database": "unavailable"},
        )

    application.include_router(auth_router)
    application.include_router(profile_router)
    application.include_router(kyc_router)
    application.include_router(salary_router)
    application.include_router(payment_webhooks_router)
    application.include_router(wallets_router)
    application.include_router(banks_router)
    application.include_router(beneficiaries_router)
    application.include_router(split_rules_router)
    application.include_router(split_executions_router)
    application.include_router(dashboard_router)
    application.include_router(transactions_router)
    application.include_router(statements_router)
    application.include_router(settings_router)
    application.include_router(notifications_router)
    application.include_router(admin_router)
    if not resolved_settings.is_production:
        application.include_router(mock_resend_router)
        application.include_router(mock_termii_router)

    return application


app = create_app()
