import pytest
from test_dag import graph, node, run

import operations
from engine import Node, TransientError, validate


def after_join(ref, conditional):
    nodes = [
        node("v", "set", "42", key="answer"),
        node("msg", "template", "other"),
        node("join", "merge"),
        node("use", "template", ref),
    ]
    edges = [("v", "join:a"), ("msg", "join:b"), ("join", "use"), ("use", "end")]
    if conditional:
        nodes.append(node("gate", "if", "false", path="input"))
        edges.extend([("start", "gate"), ("gate:true", "v"), ("gate:false", "msg")])
    else:
        edges.extend([("start", "v"), ("start", "msg")])
    return graph(nodes, edges)


@pytest.mark.parametrize("ref", ["{{ vars.answer }}", "{{ nodes.v.output }}"])
async def test_require_branch_coverage_but_keep_parallel_refs(ref):
    with pytest.raises(ValueError, match="跳过"):
        validate(after_join(ref, True))
    state, steps = await run(after_join(ref, False))
    assert state == "success" and steps["end"]["result"] == 42


def test_expression_edges():
    assert operations.render("  {{ input }}\n", {"input": [1, 2]}) == [1, 2]
    assert operations.literal("NaN", {}) == "NaN"
    assert operations.literal("Infinity", {}) == "Infinity"
    assert not operations.matches(True, "eq", 1)
    assert not operations.matches([True], "contains", 1)
    assert operations.matches("coffee", "contains", "fee")
    with pytest.raises(ValueError):
        operations.matches(1, "contains", 2)


@pytest.mark.parametrize(
    ("kind", "config"),
    [
        ("if", {"path": "input..bad[0]"}),
        ("delay", {"value": "0"}),
        ("delay", {"value": "30001"}),
        ("delay", {"value": "abc"}),
    ],
)
def test_invalid_fields(kind, config):
    from engine import check_config

    with pytest.raises(ValueError):
        check_config(Node(**node("n", kind, **config)))


async def test_unexpected_exception_isolated_and_scrubbed(monkeypatch):
    original = operations.perform

    async def fault(n, *args):
        if n.id == "v":
            raise RuntimeError("DO_NOT_REPORT")
        return await original(n, *args)

    monkeypatch.setattr(operations, "perform", fault)
    status, steps = await run(after_join("{{ input }}", False))
    assert status == "failed"
    assert steps["msg"]["status"] == "success"
    assert "DO_NOT_REPORT" not in steps["v"]["error"]
    assert steps["join"]["status"] == "blocked"


async def test_retry_recovers():
    calls = []

    async def notify(i):
        calls.append(i)

    async def request(_):
        if len(calls) == 1:
            raise TransientError("temporary")
        return {"ok": True}

    n = Node(**node("h", "http", "/demo/orders", retries=2))
    out = await operations.attempt(n, {"input": {}}, request, notify)
    assert calls == [1, 2] and out.value == {"ok": True}
