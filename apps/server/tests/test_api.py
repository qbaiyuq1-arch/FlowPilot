import os
import time

import httpx
import pytest
from test_engine import sample

pytestmark = pytest.mark.skipif(
    not os.getenv("TEST_ORIGIN"), reason="requires a running test server"
)


def test_api():
    base = os.environ["TEST_ORIGIN"]
    with httpx.Client(base_url=base, trust_env=False, headers={"Origin": base}) as c:
        assert c.get("/api/workflows").status_code == 401
        assert c.get("/api/session", headers={"Origin": "https://example.org"}).status_code == 403
        c.get("/api/session").raise_for_status()
        doc = {"name": "Integration", "graph": sample()}
        saved = c.post("/api/workflows", json=doc).raise_for_status().json()
        path = "/api/workflows/" + saved["id"]
        try:
            run = c.post(path + "/runs", json={"revision": 1}).raise_for_status().json()
            saved["graph"]["nodes"][2]["value"] = "wrong"
            c.put(path, json=saved).raise_for_status()
            assert c.put(path, json=saved).status_code == 409

            def wait_for(rid):
                for _ in range(80):
                    row = c.get("/api/runs/" + rid).raise_for_status().json()
                    if row["status"] not in ["running", "queued"]:
                        return row
                    time.sleep(0.1)
                pytest.fail("timeout")

            first = wait_for(run["id"])
            assert first["status"] == "success"
            assert first["steps"][-1]["result"] == 128
            assert first["revision"] == 1
            assert c.post(path + "/runs", json={"revision": 1}).status_code == 409
            second = wait_for(c.post(path + "/runs", json={"revision": 2}).json()["id"])
            assert second["status"] == "failed"
            assert second["steps"][-2]["node"] == "extract"
            assert second["steps"][-2]["status"] == "failed"
            assert second["steps"][-1]["status"] == "blocked"
            assert len(c.get(path + "/runs").json()) == 2
        finally:
            c.delete(path).raise_for_status()
