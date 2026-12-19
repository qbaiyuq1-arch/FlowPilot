import os

import httpx
import pytest
from test_dag import graph, node


@pytest.fixture
def client():
    with httpx.Client(base_url=os.environ["TEST_ORIGIN"], trust_env=False) as c:
        c.get("/api/session").raise_for_status()
        yield c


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
