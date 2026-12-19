import copy

from test_m3 import finish
from test_m3 import pytestmark as pytestmark

IMPORT = "/api/workflows/import"


def test_restore_only_changes_draft(client, flow):
    path, doc = flow
    run = finish(
        client, client.post(path + "/runs", json={"revision": 1, "payload": {"text": "one"}})
    )
    doc["name"] = "renamed"
    doc["graph"]["nodes"][1]["value"] = "published"
    client.put(path, json=doc).raise_for_status()
    pub = (
        client.post(path + "/release", json={"revision": 2, "webhook": True})
        .raise_for_status()
        .json()
    )
    data = {"revision": 2, "source": "run", "id": run["id"]}
    restored = client.post(path + "/restore", json=data).raise_for_status().json()
    assert restored["revision"] == 3 and restored["name"] == "renamed"
    assert restored["graph"] == run["snapshot"]
    assert client.post(path + "/restore", json=data).status_code == 409
    assert client.get(path + "/release").json()["id"] == pub["id"]
    hook = finish(
        client,
        client.post(
            "/hooks/" + doc["id"], json={}, headers={"Authorization": "Bearer " + pub["token"]}
        ),
    )
    assert hook["steps"][-1]["result"] == "published"
    live = {"revision": 3, "source": "release", "id": pub["id"]}
    restored = client.post(path + "/restore", json=live).raise_for_status().json()
    assert restored["revision"] == 4 and restored["graph"] == hook["snapshot"]
    assert client.get("/api/runs/" + run["id"]).json() == run
    client.delete(path + "/release?expected=" + pub["id"]).raise_for_status()
    assert client.post(path + "/restore", json={**live, "revision": 4}).status_code == 404


def test_portable_draft(client, flow):
    path, doc = flow
    doc["graph"]["nodes"][1].update(kind="ai", provider="local-only")
    doc["graph"]["edges"].pop()
    client.put(path, json=doc).raise_for_status()
    assert client.get(path + "/template?revision=1").status_code == 409
    template = client.get(path + "/template?revision=2").raise_for_status()
    assert "local-only" not in template.text and "provider" not in template.text
    assert "charset=utf-8" in template.headers["content-type"]
    assert set(template.json()) == {"name", "schema_version", "graph"}
    new = client.post(IMPORT, content=template.content).raise_for_status().json()
    duplicate = "/api/workflows/" + new["id"]
    assert duplicate != path
    try:
        assert new["revision"] == 1 and new["graph"]["nodes"][1]["provider"] is None
        assert client.get(duplicate + "/release").json() is None
        assert client.get(duplicate + "/runs").json() == []
    finally:
        client.delete(duplicate).raise_for_status()


def test_cannot_restore_foreign_snapshot(client, flow):
    path, doc = flow
    run = finish(
        client, client.post(path + "/runs", json={"revision": 1, "payload": {"text": "ignored"}})
    )
    pub = (
        client.post(path + "/release", json={"revision": 1, "webhook": True})
        .raise_for_status()
        .json()
    )
    blob = client.get(path + "/template?revision=1").raise_for_status()
    assert pub["token"] not in blob.text and "ignored" not in blob.text
    dest = (
        "/api/workflows/"
        + client.post(IMPORT, content=blob.content).raise_for_status().json()["id"]
    )
    try:
        for source, data in [("run", run), ("release", pub)]:
            assert (
                client.post(
                    dest + "/restore", json={"revision": 1, "source": source, "id": data["id"]}
                ).status_code
                == 404
            )
        assert client.get(dest).json()["revision"] == 1
    finally:
        client.delete(dest).raise_for_status()


def test_bad_templates_do_not_create_flows(client, flow):
    path, _ = flow
    before = client.get("/api/workflows").json()
    valid = client.get(path + "/template?revision=1").json()
    for patch in [
        {"provider": "local"},
        {"secret": "x"},
        {"id": "start"},
        {"kind": "unknown"},
        {"x": 1e10},
        {"x": "1"},
    ]:
        data = copy.deepcopy(valid)
        data["graph"]["nodes"][1].update(patch)
        assert client.post(IMPORT, json=data).status_code == 422
    for patch in [{"source": "missing"}, {"source": "body"}, {"targetHandle": "d"}, {"unknown": 1}]:
        data = copy.deepcopy(valid)
        data["graph"]["edges"][0].update(patch)
        assert client.post(IMPORT, json=data).status_code == 422
    for patch in [
        {"schema_version": 2},
        {"token": "x"},
        {"graph": {"nodes": valid["graph"]["nodes"] * 9, "edges": []}},
    ]:
        assert client.post(IMPORT, json={**valid, **patch}).status_code == 422
    assert client.post(IMPORT, content=b"[]").status_code == 422
    assert client.post(IMPORT, content=b"x" * 262145).status_code == 413
    assert client.get("/api/workflows").json() == before


def test_coordinate_limit_and_cycles(client, flow):
    path, doc = flow
    doc["graph"]["nodes"][0]["x"] = 1000001
    client.put(path, json=doc).raise_for_status()
    assert client.get(path + "/template?revision=2").status_code == 422
    graph = {
        "nodes": [{"id": k, "kind": "template", "name": k, "x": 0, "y": 1} for k in "ab"],
        "edges": [
            {"source": a, "target": b, "sourceHandle": "out", "targetHandle": "in"}
            for a, b in ["ab", "ba"]
        ],
    }
    response = client.post(IMPORT, json={"schema_version": 1, "name": "cycle", "graph": graph})
    assert response.status_code == 422 and "环路" in response.json()["detail"]
