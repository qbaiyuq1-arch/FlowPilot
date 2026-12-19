import asyncio
import os
import time

import httpx
import pytest
from test_dag import fork, graph, node

pytestmark = pytest.mark.skipif(not os.getenv("TEST_ORIGIN"), reason="requires test server")


@pytest.fixture
def client():
    base = os.environ["TEST_ORIGIN"]
    with httpx.Client(base_url=base, trust_env=False, headers={"Origin": base}) as c:
        c.get("/api/session").raise_for_status()
        yield c


def create(client, g):
    doc = (
        client.post("/api/workflows", json={"name": "M2 acceptance", "graph": g.model_dump()})
        .raise_for_status()
        .json()
    )
    return "/api/workflows/" + doc["id"]


def start(client, path):
    rid = client.post(path + "/runs", json={"revision": 1}).raise_for_status().json()["id"]
    return "/api/runs/" + rid


def wait(client, path, predicate):
    for _ in range(120):
        data = client.get(path).raise_for_status().json()
        if predicate(data):
            return data
        time.sleep(0.05)
    pytest.fail("run did not reach expected state")


def test_branch_history_and_debug(client):
    path = create(client, fork())
    try:
        rid = start(client, path)
        data = wait(client, rid, lambda r: r["status"] not in ("running", "queued"))
        assert data["status"] == "success"
        steps = {s["node"]: s for s in data["steps"]}
        assert steps["test"]["branch"] == "true"
        assert steps["no"]["status"] == "skipped"
        assert steps["join"]["input"] == [5]
        assert client.post(rid + "/cancel").json() == {"status": "success"}
        debug = {
            "node": node("x", "template", "{{ vars.x }}"),
            "input": {},
            "variables": {"x": False},
        }
        assert client.post("/api/debug", json=debug).json()["result"] is False
        debug["node"] = node("x", "extract", "missing")
        assert client.post("/api/debug", json=debug).status_code == 422
        assert len(client.get(path + "/runs").json()) == 1
    finally:
        client.delete(path).raise_for_status()


def test_cancel_running_and_queued(client):
    g = graph([node("slow", "delay", "20000")], [("start", "slow"), ("slow", "end")])
    path = create(client, g)
    runs = []
    try:
        for _ in range(4):
            runs.append(start(client, path))
        wait(client, runs[0], lambda r: r["steps"][1]["status"] == "running")
        assert client.get(runs[-1]).json()["status"] == "queued"
        for rid in reversed(runs):
            assert client.post(rid + "/cancel").json()["status"] == "cancelled"
            record = client.get(rid).json()
            assert record["status"] == "cancelled"
            assert record["steps"][-1]["status"] == "cancelled"
            assert all(s["status"] not in ("running", "queued") for s in record["steps"])
    finally:
        for rid in runs:
            client.post(rid + "/cancel")
        client.delete(path).raise_for_status()


def test_debug_size_per_value(client):
    payload = {
        "node": node("t", "template", "{{ input }}"),
        "input": "ok",
        "outputs": {"left": "x" * 150000, "right": "x" * 150000},
    }
    assert client.post("/api/debug", json=payload).status_code == 200
    payload["outputs"]["left"] = "x" * 270000
    assert client.post("/api/debug", json=payload).status_code == 422


async def test_debug_concurrency_limit(client):
    payload = {"node": node("delay", "delay", "1200"), "input": "demo"}
    async with httpx.AsyncClient(
        base_url=client.base_url, cookies=client.cookies, trust_env=False
    ) as c:
        responses = await asyncio.gather(*(c.post("/api/debug", json=payload) for _ in range(3)))
        assert sorted(r.status_code for r in responses) == [200, 200, 429]
