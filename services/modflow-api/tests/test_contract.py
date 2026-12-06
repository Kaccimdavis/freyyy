import hashlib
import hmac
import json
import os
import time
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

import main


class ModFlowApiContractTests(unittest.TestCase):
    def test_health_fails_closed_without_database(self):
        with patch.dict(os.environ, {"DATABASE_URL": ""}, clear=False):
            with patch.object(main, "DATABASE_URL", ""):
                with patch.object(main, "_pool", None):
                    response = TestClient(main.app).get("/health")
        self.assertEqual(response.status_code, 503)
        self.assertFalse(response.json()["ok"])

    def test_request_rejects_missing_secret(self):
        with patch.object(main, "SHARED_SECRET", ""):
            with self.assertRaises(main.HTTPException) as caught:
                main.verify_request(str(int(time.time())), "nonce-1", "0" * 64)
        self.assertEqual(caught.exception.status_code, 503)

    def test_request_rejects_stale_timestamp(self):
        with patch.object(main, "SHARED_SECRET", "x" * 40):
            with self.assertRaises(main.HTTPException) as caught:
                main.verify_request(str(int(time.time()) - 600), "nonce-1", "0" * 64)
        self.assertEqual(caught.exception.status_code, 401)

    def test_request_rejects_bad_signature(self):
        with patch.object(main, "SHARED_SECRET", "x" * 40):
            with self.assertRaises(main.HTTPException) as caught:
                main.verify_request(str(int(time.time())), "nonce-1", "0" * 64)
        self.assertEqual(caught.exception.status_code, 401)

    def test_analysis_market_data_response_signs_its_own_path(self):
        secret = "s" * 48
        timestamp = str(int(time.time()))
        nonce = "nonce-market-data"
        path = "/v1/analysis/market-data"
        payload = {"ok": True, "engine": "modflow", "symbol": "XAUUSD"}
        with patch.object(main, "SHARED_SECRET", secret):
            response = main.signed_response(payload, timestamp, nonce, path)
        body = json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode()
        digest = hashlib.sha256(body).hexdigest()
        canonical = f"{timestamp}\\n{nonce}\\nGET\\n{path}\\n{digest}\\n"
        expected = hmac.new(secret.encode(), canonical.encode(), hashlib.sha256).hexdigest()
        self.assertEqual(response.headers["x-modflow-signature"], expected)

    def test_response_signature_matches_freyr_contract(self):
        secret = "s" * 48
        timestamp = str(int(time.time()))
        nonce = "nonce-123"
        payload = {"ok": True, "engine": "modflow", "signals": [], "pending_events": []}
        with patch.object(main, "SHARED_SECRET", secret):
            response = main.signed_response(payload, timestamp, nonce)

        body = json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode()
        digest = hashlib.sha256(body).hexdigest()
        canonical = f"{timestamp}\n{nonce}\nGET\n/v1/signals\n{digest}\n"
        expected = hmac.new(secret.encode(), canonical.encode(), hashlib.sha256).hexdigest()
        self.assertEqual(response.headers["x-modflow-timestamp"], timestamp)
        self.assertEqual(response.headers["x-modflow-nonce"], nonce)
        self.assertEqual(response.headers["x-modflow-content-sha256"], digest)
        self.assertEqual(response.headers["x-modflow-signature"], expected)


if __name__ == "__main__":
    unittest.main()
