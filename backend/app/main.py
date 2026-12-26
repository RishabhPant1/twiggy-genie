from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from starlette.types import ASGIApp, Receive, Scope, Send

from backend.app.api import router as api_router
from backend.app.config import ROOT_DIR, get_settings
from backend.app.db import SessionLocal, init_db
from backend.app.mcp_server import build_mcp_bundle, get_registered_tool_names
from backend.app.seed import seed_database
from backend.app.simulator import register_main_loop


class ExactMCPPathMiddleware:
    """Route exact /mcp requests straight to the MCP ASGI app with zero 307 redirects."""

    def __init__(self, app: ASGIApp, mcp_app: ASGIApp):
        self.app = app
        self.mcp_app = mcp_app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and scope.get("path") == "/mcp":
            rewritten = dict(scope)
            rewritten["path"] = "/"
            rewritten["raw_path"] = b"/"
            await self.mcp_app(rewritten, receive, send)
            return
        await self.app(scope, receive, send)


def create_app() -> FastAPI:
    settings = get_settings()
    mcp_server, mcp_asgi_app = build_mcp_bundle()

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        # Auto-create schema and idempotently seed twiggy_genie_v1 + demo logins on startup.
        init_db()
        db = SessionLocal()
        try:
            seed_database(db)
        finally:
            db.close()

        # Register the main event loop so sync REST endpoints (POST /api/orders) can start the simulator.
        register_main_loop(asyncio.get_running_loop())

        # Start a fresh MCP Streamable HTTP session manager inside FastAPI's lifespan.
        try:
            async with mcp_server.session_manager.run():
                yield
        finally:
            register_main_loop(None)

    app = FastAPI(
        title="Twiggy Genie API & MCP Server",
        version="1.0.0",
        description="Safe, MCP-native food ordering platform with code-level guardrails and Genie AI web agent.",
        lifespan=lifespan,
    )

    # Added before CORSMiddleware so CORS wraps /mcp (Starlette middleware runs LIFO).
    app.add_middleware(ExactMCPPathMiddleware, mcp_app=mcp_asgi_app)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(api_router)

    @app.get("/api/mcp/info")
    def mcp_info():
        return {
            "endpoint": "/mcp",
            "transport": "streamable-http",
            "auth": "Authorization: Bearer <token>",
            "test_token_endpoint": "POST /api/eval/token",
            "tools": get_registered_tool_names(mcp_server),
        }

    # Mount for /mcp/ and subpaths; exact /mcp is handled above without 307 redirects.
    app.mount("/mcp", mcp_asgi_app)

    # Single-origin static SPA serving when frontend/dist exists (ideal for cloud deploy).
    dist_dir: Path = ROOT_DIR / "frontend" / "dist"
    if dist_dir.is_dir():
        assets_dir = dist_dir / "assets"
        if assets_dir.is_dir():
            app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

        @app.get("/{full_path:path}", include_in_schema=False)
        def serve_spa(full_path: str):
            if full_path.startswith("api/") or full_path == "mcp" or full_path.startswith("mcp/"):
                raise HTTPException(status_code=404, detail="Not found")
            candidate = (dist_dir / full_path).resolve()
            if full_path and candidate.is_file() and str(candidate).startswith(str(dist_dir.resolve())):
                return FileResponse(str(candidate))
            return FileResponse(str(dist_dir / "index.html"))

    return app


app = create_app()
