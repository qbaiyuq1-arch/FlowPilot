import os
import time
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import httpx
import pytest
from sqlalchemy import select
from test_dag import graph, node

pytestmark = pytest.mark.skipif(
    not os.getenv("TEST_ORIGIN"), reason="requires a dedicated test server"
)


@pytest.fixture
def client():
    with httpx.Client(base_url=os.environ["TEST_ORIGIN"], trust_env=False) as c:
        c.get("/api/session").raise_for_status()
        yield c


def finish(c, reply):
    path = "/api/runs/" + reply.raise_for_status().json()["id"]
    for _ in range(100):
        row = c.get(path).raise_for_status().json()
        if row["status"] not in ("queued", "running"):
            return row
        time.sleep(0.05)
    pytest.fail("run did not finish")


@pytest.fixture
def flow(client):
    g = graph(
        [node("body", "template", "旧：{{ input.text }}")], [("start", "body"), ("body", "end")]
    )
    doc = (
        client.post("/api/workflows", json={"name": "M3 fixture", "graph": g.model_dump()})
        .raise_for_status()
        .json()
    )
    path = "/api/workflows/" + doc["id"]
    try:
        yield path, doc
    finally:
        client.delete(path).raise_for_status()


def test_release_webhook_exports(client, flow):
    path, doc = flow
    hook = "/hooks/" + doc["id"]
    pub = path + "/release"
    assert client.post(hook, json={}).status_code == 401
    assert client.post(pub, json={"revision": 1, "cron": "bad"}).status_code == 422
    release = client.post(pub, json={"revision": 1, "webhook": True}).raise_for_status().json()
    headers = {"Authorization": "Bearer " + release["token"]}
    assert release["token"] not in client.get(pub).text
    assert client.post(hook, json={}, headers={"Authorization": "Bearer wrong"}).status_code == 401
    assert client.post(hook, content=b"bad", headers=headers).status_code == 422
    assert client.post(hook, content=b"x" * 270000, headers=headers).status_code == 413
    doc["graph"]["nodes"][1]["value"] = "新：{{ input.text }}"
    client.put(path, json=doc).raise_for_status()
    assert client.post(pub, json={"revision": 1, "webhook": True}).status_code == 409
    run = finish(client, client.post(hook, json={"text": "中文"}, headers=headers))
    assert (run["source"], run["revision"], run["steps"][-1]["result"]) == (
        "webhook",
        1,
        "旧：中文",
    )
    for ext in ("json", "txt", "md"):
        data = client.get("/api/runs/" + run["id"] + "/export/" + ext).raise_for_status()
        assert (data.json() if ext == "json" else data.content.decode()) == "旧：中文"
        assert "attachment" in data.headers["content-disposition"]
        assert "charset=utf-8" in data.headers["content-type"]
    fresh = (
        client.post(pub, json={"revision": 2, "webhook": True, "expected": release["id"]})
        .raise_for_status()
        .json()
    )
    assert not fresh["token"]
    run = finish(client, client.post(hook, json={"text": "二"}, headers=headers))
    assert run["steps"][-1]["result"] == "新：二"
    assert client.delete(pub + "?expected=" + release["id"]).status_code == 409
    client.delete(pub + "?expected=" + fresh["id"]).raise_for_status()
    assert client.post(hook, json={}, headers=headers).status_code == 401


def test_empty_hook_and_wrong_token(client, flow):
    path, doc = flow
    doc["graph"]["nodes"][1]["value"] = "{{ input }}"
    client.put(path, json=doc).raise_for_status()
    result = (
        client.post(path + "/release", json={"revision": 2, "webhook": True})
        .raise_for_status()
        .json()
    )
    url = "/hooks/" + doc["id"]
    assert client.post(url, headers={"Authorization": "Bearer " + "x" * 43}).status_code == 401
    row = finish(client, client.post(url, headers={"Authorization": "Bearer " + result["token"]}))
    assert row["steps"][-1]["result"] == {}
    assert result["token"] not in str(row)


def test_cron_restart_and_dedup(client, flow):
    from automation import claim_due
    from db import db, releases

    path, doc = flow
    doc["graph"]["nodes"][1]["value"] = "published"
    client.put(path, json=doc).raise_for_status()
    pub = path + "/release"
    r = (
        client.post(pub, json={"revision": 2, "cron": "*/5 * * * *", "zone": "Asia/Shanghai"})
        .raise_for_status()
        .json()
    )
    due = datetime.fromisoformat(r["next_due"])
    assert due.minute % 5 == 0
    # Simulate downtime and duplicate ticks inside an isolated transaction.
    with db.connect() as conn:
        assert claim_due(conn, doc["id"], due + timedelta(hours=1), restart=True) is None
        info = conn.execute(select(releases).where(releases.c.flow == doc["id"])).mappings().one()
        assert info["missed"] == due
        now = info["next_due"]
        triggered = claim_due(conn, doc["id"], now)
        assert triggered and claim_due(conn, doc["id"], now) is None
        conn.rollback()
    client.delete(pub + "?expected=" + r["id"]).raise_for_status()


def test_real_timer(client, flow):
    from db import db, releases

    path, doc = flow
    doc["graph"]["nodes"][1]["value"] = "published"
    client.put(path, json=doc).raise_for_status()
    pub = path + "/release"
    release = client.post(pub, json={"revision": 2, "cron": "0 0 1 1 *"}).raise_for_status().json()
    doc["graph"]["nodes"][1]["value"] = "draft"
    client.put(path, json={**doc, "revision": 2}).raise_for_status()
    with db.begin() as conn:
        conn.execute(
            releases.update().where(releases.c.flow == doc["id"]).values(next_due=datetime.now(UTC))
        )
    for _ in range(80):
        rows = client.get(path + "/runs").json()
        if rows and rows[0]["status"] == "success":
            break
        time.sleep(0.1)
    assert len(rows) == 1 and rows[0]["source"] == "cron" and rows[0]["revision"] == 2
    assert client.get("/api/runs/" + rows[0]["id"]).json()["steps"][-1]["result"] == "published"
    client.delete(pub + "?expected=" + release["id"]).raise_for_status()


def test_reject_unapproved_provider(client):
    secret = uuid4().hex
    r = client.post(
        "/api/providers",
        json={"name": "invalid", "base": "http://localhost:4444/v1", "secret": secret},
    )
    assert r.status_code == 422 and secret not in r.text
