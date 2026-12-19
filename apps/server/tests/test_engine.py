from itertools import pairwise

import pytest

from engine import Graph, extract, fetch, validate


def sample():
    kinds = ["manual", "http", "extract", "output"]
    return {
        "nodes": [
            {
                "id": k,
                "kind": k,
                "name": k,
                "x": 0,
                "y": 0,
                "value": {"http": "/demo/orders", "extract": "data.total"}.get(k, ""),
            }
            for k in kinds
        ],
        "edges": [
            {"source": a, "target": b, "sourceHandle": "out", "targetHandle": "in"}
            for a, b in pairwise(kinds)
        ],
    }


def test_order_by_edges_not_coordinates():
    data = sample()
    data["nodes"].reverse()
    assert [n.kind for n in validate(Graph(**data))] == ["manual", "http", "extract", "output"]


@pytest.mark.parametrize("case", ["cycle", "disconnected", "handle", "duplicate", "missing"])
def test_bad_graph(case):
    data = sample()
    if case == "cycle":
        data["edges"][0]["target"] = "output"
        data["edges"][2]["target"] = "http"
    elif case == "handle":
        data["edges"][1]["sourceHandle"] = "false"
    elif case == "disconnected":
        data["edges"].pop()
    elif case == "duplicate":
        data["nodes"].append(data["nodes"][0])
    else:
        data["edges"][0]["target"] = "gone"
    with pytest.raises(ValueError):
        validate(Graph(**data))


def test_json_types():
    src = {"user": [{"id": 0, "active": False, "tags": ["a"]}]}
    assert extract(src, "user.0.id") == 0
    assert extract(src, "user.0.active") is False
    assert extract(src, "user.0.tags") == ["a"]
    for key in ["user.-1", "user.1", "user.0.bad", "user..0"]:
        with pytest.raises(ValueError):
            extract(src, key)


@pytest.mark.parametrize(
    "url",
    [
        "http://localhost:8000/api/workflows",
        "https://example.org.evil.test",
        "https://user:pw@example.org/",
        "file:///foo",
        "//example.org",
        "https://example.org/?token=abc",
    ],
)
async def test_deny_unapproved_targets(url):
    with pytest.raises(ValueError):
        await fetch(url, {"https://example.org"}, "http://127.0.0.1:8000")
