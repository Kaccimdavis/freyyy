from __future__ import annotations

import hashlib
import hmac
import json
import os
import time
from contextlib import contextmanager
from typing import Any, Iterator

import psycopg
from fastapi import FastAPI, Header, HTTPException
from fastapi.responses import JSONResponse
from google.cloud.sql.connector import Connector, IPTypes
from google.oauth2 import service_account
from psycopg.rows import dict_row


SHARED_SECRET = os.environ.get("FREYR_MODFLOW_SHARED_SECRET", "").strip()
MAX_DATA_AGE_MS = 180_000
MAX_CLOCK_SKEW_SECONDS = 30
_connector: Connector | None = None


def connector() -> Connector:
    global _connector
    if _connector is None:
        credentials_json = os.environ.get("GCP_SERVICE_ACCOUNT_JSON", "").strip()
        credentials = None
        if credentials_json:
            credentials = service_account.Credentials.from_service_account_info(
                json.loads(credentials_json)
            )
        _connector = Connector(
            credentials=credentials,
            refresh_strategy="LAZY",
        )
    return _connector


@contextmanager
def db_connection() -> Iterator[psycopg.Connection]:
    instance = os.environ.get("INSTANCE_CONNECTION_NAME", "").strip()
    user = os.environ.get("DB_USER", "").strip()
    password = os.environ.get("DB_PASS", "")
    database = os.environ.get("DB_NAME", "").strip()
    if not all((instance, user, password, database)):
        raise RuntimeError("Firebase SQL Connect / Cloud SQL settings are incomplete")
    conn = connector().connect(
        instance,
        "psycopg",
        user=user,
        password=password,
        db=database,
        ip_type=IPTypes.PUBLIC,
        row_factory=dict_row,
    )
    try:
        yield conn
    finally:
        conn.close()


app = FastAPI(title="ModFlow Signal API", version="1.0.0")


@app.on_event("shutdown")
def close_connector() -> None:
    if _connector is not None:
        _connector.close()


def verify_request(timestamp: str, nonce: str, signature: str, path: str = "/v1/signals") -> None:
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

    canonical = f"{timestamp}\n{nonce}\nGET\n{path}\n"
    expected = hmac.new(SHARED_SECRET.encode(), canonical.encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, signature.lower()):
        raise HTTPException(status_code=401, detail="Invalid request signature")

    # The nonce is claimed transactionally in Cloud SQL. Process memory is not replay-safe
    # across serverless instances or cold starts.
    try:
        with db_connection() as conn:
            conn.execute(
                "DELETE FROM modflow_nonce_claims WHERE created_at < now() - interval '10 minutes'"
            )
            row = conn.execute(
                """
                INSERT INTO modflow_nonce_claims (nonce, created_at)
                VALUES (%s, now())
                ON CONFLICT (nonce) DO NOTHING
                RETURNING nonce
                """,
                (nonce,),
            ).fetchone()
            if row is None:
                raise HTTPException(status_code=401, detail="Request nonce already used")
            conn.commit()
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Replay-protection store unavailable") from exc


def signed_response(
    payload: dict[str, Any], timestamp: str, nonce: str, path: str = "/v1/signals"
) -> JSONResponse:
    body = json.dumps(payload, separators=(",", ":"), ensure_ascii=False)
    content_hash = hashlib.sha256(body.encode("utf-8")).hexdigest()
    canonical = f"{timestamp}\n{nonce}\nGET\n{path}\n{content_hash}\n"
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


def fresh_heartbeat(conn: psycopg.Connection) -> dict[str, Any]:
    row = conn.execute(
        """
        SELECT healthy, source, observed_at,
               (extract(epoch FROM (now() - observed_at)) * 1000)::bigint AS data_age_ms
        FROM modflow_worker_heartbeat
        WHERE worker_id = 'primary'
        """
    ).fetchone()
    if not row:
        raise HTTPException(status_code=503, detail="ModFlow worker heartbeat is missing")
    age = int(row["data_age_ms"])
    if not row["healthy"] or age < 0 or age > MAX_DATA_AGE_MS:
        raise HTTPException(status_code=503, detail="ModFlow market data is stale or unhealthy")
    return row


@app.get("/health")
def health() -> JSONResponse:
    try:
        with db_connection() as conn:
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
        healthy = bool(row["healthy"]) and 0 <= age <= MAX_DATA_AGE_MS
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
    x_freyr_timestamp: str = Header(default=""),
    x_freyr_nonce: str = Header(default=""),
    x_freyr_signature: str = Header(default=""),
) -> JSONResponse:
    path = "/v1/signals"
    verify_request(x_freyr_timestamp, x_freyr_nonce, x_freyr_signature, path)
    try:
        with db_connection() as conn:
            heartbeat = fresh_heartbeat(conn)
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
            "data_age_ms": int(heartbeat["data_age_ms"]),
            "signals": [row["payload"] for row in active],
            "pending_events": [row["payload"] for row in pending],
            "active_trade": trade["active_trade"] if trade else None,
            "generated_at": int(time.time() * 1000),
        }
        return signed_response(payload, x_freyr_timestamp, x_freyr_nonce, path)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=503, detail="ModFlow signal store unavailable") from exc


@app.get("/v1/analysis/market-data")
def analysis_market_data(
    x_freyr_timestamp: str = Header(default=""),
    x_freyr_nonce: str = Header(default=""),
    x_freyr_signature: str = Header(default=""),
) -> JSONResponse:
    path = "/v1/analysis/market-data"
    verify_request(x_freyr_timestamp, x_freyr_nonce, x_freyr_signature, path)
    try:
        with db_connection() as conn:
            fresh_heartbeat(conn)
            row = conn.execute(
                """
                SELECT payload, observed_at,
                       (extract(epoch FROM (now() - observed_at)) * 1000)::bigint AS data_age_ms
                FROM modflow_market_data_snapshots
                WHERE snapshot_id = 'primary'
                """
            ).fetchone()
        if not row:
            raise HTTPException(status_code=503, detail="ModFlow market-data snapshot is missing")
        age = int(row["data_age_ms"])
        if age < 0 or age > MAX_DATA_AGE_MS:
            raise HTTPException(status_code=503, detail="ModFlow market-data snapshot is stale")
        payload = dict(row["payload"])
        payload["observed_at"] = int(row["observed_at"].timestamp() * 1000)
        payload["data_age_ms"] = age
        if (
            payload.get("ok") is not True
            or payload.get("engine") != "modflow"
            or payload.get("symbol") != "XAUUSD"
            or payload.get("provider_symbol") != "XAUUSDT"
            or not isinstance(payload.get("candles"), list)
            or len(payload["candles"]) < 15
        ):
            raise HTTPException(status_code=503, detail="ModFlow market-data snapshot failed validation")
        return signed_response(payload, x_freyr_timestamp, x_freyr_nonce, path)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=503, detail="ModFlow market-data store unavailable") from exc
