from __future__ import annotations

import hashlib
import hmac
import os
import time
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool


DATABASE_URL = os.environ.get("DATABASE_URL", "").strip()
SHARED_SECRET = os.environ.get("FREYR_MODFLOW_SHARED_SECRET", "").strip()
MAX_DATA_AGE_MS = 180_000
MAX_CLOCK_SKEW_SECONDS = 30
_pool: ConnectionPool | None = None


def pool() -> ConnectionPool:
    global _pool
    if _pool is None:
        if not DATABASE_URL:
            raise RuntimeError("DATABASE_URL is not configured")
        _pool = ConnectionPool(
            conninfo=DATABASE_URL,
            min_size=1,
            max_size=4,
            kwargs={"row_factory": dict_row},
            open=False,
        )
        _pool.open(wait=True)
    return _pool


@asynccontextmanager
async def lifespan(_: FastAPI):
    if DATABASE_URL:
        pool()
    yield
    if _pool is not None:
        _pool.close()


app = FastAPI(title="ModFlow Signal API", version="1.0.0", lifespan=lifespan)


def verify_request(timestamp: str, nonce: str, signature: str) -> None:
    if not SHARED_SECRET or len(SHARED_SECRET) < 32:
        raise HTTPException(status_code=503, detail="ModFlow API authentication is not configured")
    try:
        request_time = int(timestamp)
    except (TypeError, ValueError):
        raise HTTPException(status_code=401, detail="Invalid request timestamp")
    if abs(int(time.time()) - request_time) > MAX_CLOCK_SKEW_SECONDS:
        raise HTTPException(status_code=401, detail="Request timestamp outside allowed window")
    if not nonce or len(nonce) > 128 or not signature:
        raise HTTPException(status_code=401, detail="Missing authentication headers")

    canonical = f"{timestamp}\n{nonce}\nGET\n/v1/signals\n"
    expected = hmac.new(SHARED_SECRET.encode(), canonical.encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, signature.lower()):
        raise HTTPException(status_code=401, detail="Invalid request signature")

    # Persist nonce claims in PostgreSQL. In-memory replay caches are unsafe across
    # serverless instances and restarts.
    try:
        with pool().connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "DELETE FROM modflow_nonce_claims WHERE created_at < now() - interval '10 minutes'"
                )
                cur.execute(
                    """
                    INSERT INTO modflow_nonce_claims (nonce, created_at)
                    VALUES (%s, now())
                    ON CONFLICT (nonce) DO NOTHING
                    RETURNING nonce
                    """,
                    (nonce,),
                )
                if cur.fetchone() is None:
                    raise HTTPException(status_code=401, detail="Request nonce already used")
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Replay-protection store unavailable") from exc


def signed_response(payload: dict[str, Any], timestamp: str, nonce: str) -> JSONResponse:
    import json

    body = json.dumps(payload, separators=(",", ":"), ensure_ascii=False)
    content_hash = hashlib.sha256(body.encode("utf-8")).hexdigest()
    canonical = f"{timestamp}\n{nonce}\nGET\n/v1/signals\n{content_hash}\n"
    signature = hmac.new(SHARED_SECRET.encode(), canonical.encode(), hashlib.sha256).hexdigest()
    return JSONResponse(
        content=payload,
        headers={
            "Cache-Control": "no-store",
            "x-modflow-timestamp": timestamp,
            "x-modflow-nonce": nonce,
            "x-modflow-content-sha256": content_hash,
            "x-modflow-signature": signature,
        },
    )


@app.get("/health")
def health() -> JSONResponse:
    try:
        with pool().connection() as conn:
            row = conn.execute(
                """
                SELECT healthy, source, observed_at,
                       (extract(epoch FROM (now() - observed_at)) * 1000)::bigint AS data_age_ms
                FROM modflow_worker_heartbeat
                WHERE worker_id = 'primary'
                """
            ).fetchone()
        if not row:
            return JSONResponse({"ok": False, "status": "worker_missing"}, status_code=503)
        age = int(row["data_age_ms"])
        healthy = bool(row["healthy"]) and age <= MAX_DATA_AGE_MS
        return JSONResponse(
            {
                "ok": healthy,
                "engine": "modflow",
                "status": "live" if healthy else "stale_or_unhealthy",
                "source": row["source"],
                "observed_at": int(row["observed_at"].timestamp() * 1000),
                "data_age_ms": age,
            },
            status_code=200 if healthy else 503,
        )
    except Exception:
        return JSONResponse({"ok": False, "status": "database_unavailable"}, status_code=503)


@app.get("/v1/signals")
def signals(
    request: Request,
    x_freyr_timestamp: str = Header(default=""),
    x_freyr_nonce: str = Header(default=""),
    x_freyr_signature: str = Header(default=""),
) -> JSONResponse:
    verify_request(x_freyr_timestamp, x_freyr_nonce, x_freyr_signature)

    try:
        with pool().connection() as conn:
            heartbeat = conn.execute(
                """
                SELECT healthy, source, observed_at,
                       (extract(epoch FROM (now() - observed_at)) * 1000)::bigint AS data_age_ms
                FROM modflow_worker_heartbeat
                WHERE worker_id = 'primary'
                """
            ).fetchone()
            if not heartbeat:
                raise HTTPException(status_code=503, detail="ModFlow worker has not reported health")
            age = int(heartbeat["data_age_ms"])
            if not heartbeat["healthy"] or age < 0 or age > MAX_DATA_AGE_MS:
                raise HTTPException(status_code=503, detail="ModFlow market data is stale or unhealthy")

            active = conn.execute(
                "SELECT payload FROM modflow_signal_events WHERE status = 'active' ORDER BY created_at DESC"
            ).fetchall()
            pending = conn.execute(
                "SELECT payload FROM modflow_signal_events WHERE status = 'pending' ORDER BY created_at DESC"
            ).fetchall()
            trade = conn.execute(
                "SELECT active_trade FROM modflow_engine_state WHERE state_id = 'primary'"
            ).fetchone()

        payload = {
            "ok": True,
            "engine": "modflow",
            "symbol": "XAUUSD",
            "source": heartbeat["source"],
            "webhook_configured": False,
            "observed_at": int(heartbeat["observed_at"].timestamp() * 1000),
            "data_age_ms": age,
            "signals": [row["payload"] for row in active],
            "pending_events": [row["payload"] for row in pending],
            "active_trade": trade["active_trade"] if trade else None,
            "generated_at": int(time.time() * 1000),
        }
        return signed_response(payload, x_freyr_timestamp, x_freyr_nonce)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=503, detail="ModFlow signal store unavailable") from exc
