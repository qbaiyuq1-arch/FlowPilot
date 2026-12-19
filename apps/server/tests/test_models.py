import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Event, Thread
from uuid import uuid4

import httpx
import pytest
from sqlalchemy import select
from test_dag import graph, node
from test_m3 import finish

BASE = os.getenv("TEST_AI_BASE")
pytestmark = pytest.mark.skipif(
    not os.getenv("TEST_ORIGIN") or BASE != "http://127.0.0.1:18503/v1",
    reason="requires local test API and loopback stub",
)


@pytest.fixture
def stub():
    calls = []
    waiting = Event()
    stop = Event()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_POST(self):
            data = json.loads(self.rfile.read(int(self.headers["content-length"])))
            key = self.headers.get("Authorization", "")
            calls.append((self.path, key, data))
            model = data["model"]
            if model == "wait":
                waiting.set()
                stop.wait(6)
                return
            self.send_response({"bad": 503, "redirect": 302}.get(model, 200))
            self.send_header("Content-Encoding", "Identity")
            if model == "redirect":
                self.send_header("Location", BASE + "/other")
            self.end_headers()
            text = "收到：" + data["messages"][0]["content"] + " " + key
            self.wfile.write(json.dumps({"choices": [{"message": {"content": text}}]}).encode())

    with ThreadingHTTPServer(("127.0.0.1", 18503), Handler) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield calls, waiting
        finally:
            stop.set()
            server.shutdown()
            thread.join()


@pytest.fixture
def client():
    with httpx.Client(base_url=os.environ["TEST_ORIGIN"], trust_env=False) as c:
        c.get("/api/session").raise_for_status()
        yield c


def test_model_flow(client, stub):
    from db import db, providers

    calls, waiting = stub
    sentinel = uuid4().hex
    pid = (
        client.post("/api/providers", json={"name": "test", "base": BASE + "/", "secret": sentinel})
        .raise_for_status()
        .json()["id"]
    )
    with db.connect() as conn:
        ciphertext = conn.scalar(select(providers.c.ciphertext).where(providers.c.id == pid))
        assert ciphertext and sentinel not in ciphertext
    assert sentinel not in client.get("/api/providers").text
    ai = node("ai", "ai", "摘要：{{ input.title }}", provider=pid, model="mock")
    g = graph([ai], [("start", "ai"), ("ai", "end")])
    g.nodes[-1].kind = "export"
    doc = (
        client.post("/api/workflows", json={"name": "AI test", "graph": g.model_dump()})
        .raise_for_status()
        .json()
    )
    path = "/api/workflows/" + doc["id"]
    provider = "/api/providers/" + pid
    try:
        run = finish(
            client, client.post(path + "/runs", json={"revision": 1, "payload": {"title": "中文"}})
        )
        assert run["status"] == "success"
        assert run["steps"][-1]["result"] == "收到：摘要：中文 Bearer [REDACTED]"
        assert calls[0][0] == "/v1/chat/completions" and calls[0][1] == "Bearer " + sentinel
        assert not calls[0][2]["stream"]
        assert sentinel not in json.dumps(run)
        assert sentinel not in client.get("/api/runs/" + run["id"] + "/export/md").text
        for i, model in enumerate(["bad", "redirect"], 2):
            r = client.post(
                "/api/debug", json={"node": {**ai, "model": model}, "input": {"title": "test"}}
            )
            assert r.status_code == 422 and sentinel not in r.text and len(calls) == i
        pub = (
            client.post(path + "/release", json={"revision": 1, "webhook": True})
            .raise_for_status()
            .json()
        )
        assert client.delete(provider).status_code == 409
        client.delete(path + "/release?expected=" + pub["id"]).raise_for_status()
        doc["graph"]["nodes"][1]["model"] = "wait"
        client.put(path, json=doc).raise_for_status()
        rid = client.post(
            path + "/runs", json={"revision": 2, "payload": {"title": "cancel"}}
        ).json()["id"]
        assert waiting.wait(4)
        assert client.post("/api/runs/" + rid + "/cancel").json()["status"] == "cancelled"
        client.delete(provider).raise_for_status()
        assert (
            client.post("/api/debug", json={"node": ai, "input": {"title": "a"}}).status_code == 422
        )
    finally:
        client.delete(path)
        client.delete(provider)


def test_loopback_no_key(client, stub):
    assert (
        client.post("/api/providers", json={"name": "bad", "base": BASE, "secret": "1"}).status_code
        == 422
    )
    calls, _ = stub
    pid = (
        client.post("/api/providers", json={"name": "local", "base": BASE})
        .raise_for_status()
        .json()["id"]
    )
    try:
        data = {"node": node("n", "ai", "hi", model="mock", provider=pid), "input": {}}
        assert client.post("/api/debug", json=data).status_code == 200
        assert not calls[0][1]
    finally:
        client.delete("/api/providers/" + pid)


def test_missing_or_corrupt_master_key(client, tmp_path, monkeypatch):
    import models_api

    pid = (
        client.post("/api/providers", json={"name": "failure", "base": BASE, "secret": uuid4().hex})
        .raise_for_status()
        .json()["id"]
    )
    try:
        monkeypatch.setattr(models_api, "key_path", tmp_path / "missing.key")
        with pytest.raises(ValueError, match="无法解密"):
            models_api.resolve(pid)
        models_api.key_path.write_bytes(b"invalid-test-key")
        with pytest.raises(ValueError, match="无法解密"):
            models_api.resolve(pid)
    finally:
        client.delete("/api/providers/" + pid)
