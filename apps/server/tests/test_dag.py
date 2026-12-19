import asyncio

import pytest

from dag import dispatch
from engine import Graph, Node, validate
from operations import render


def node(id, kind, value="", **config):
    return dict(id=id, kind=kind, value=value, name=id, x=0, y=0, **config)


def graph(nodes, edges):
    return Graph(
        nodes=[node("start", "manual"), *nodes, node("end", "output")],
        edges=[
            dict(
                source=a.split(":")[0],
                target=b.split(":")[0],
                sourceHandle=a.partition(":")[2] or "out",
                targetHandle=b.partition(":")[2] or "in",
            )
            for a, b in edges
        ],
    )


def fork(threshold="4"):
    return graph(
        [
            node("set", "set", "5", key="total"),
            node("test", "if", threshold, path="vars.total", op="gt"),
            node("yes", "template", "{{ vars.total }}"),
            node("no", "template", "少于 {{ vars.total }}"),
            node("join", "merge"),
        ],
        [
            ("start", "set"),
            ("set", "test"),
            ("test:true", "yes"),
            ("test:false", "no"),
            ("no", "join:b"),
            ("yes", "join:a"),
            ("join", "end"),
        ],
    )


async def run(g):
    records = {}

    async def report(i, n, **values):
        records.setdefault(n.id, {}).update(values)

    result = await dispatch(g, validate(g), report)
    return result, records


@pytest.mark.parametrize(
    ("threshold", "unused", "expected"), [("4", "no", [5]), ("6", "yes", ["少于 5"])]
)
async def test_route(threshold, unused, expected):
    status, steps = await run(fork(threshold))
    assert status == "success"
    assert steps[unused]["status"] == "skipped"
    assert steps["end"]["result"] == expected
    assert steps["join"]["input"] == expected


def parallel():
    return graph(
        [
            node("slow", "delay", "50"),
            node("a", "template", "first"),
            node("b", "template", "second"),
            node("merge", "merge"),
        ],
        [
            ("start", "slow"),
            ("slow", "a"),
            ("start", "b"),
            ("b", "merge:b"),
            ("a", "merge:a"),
            ("merge", "end"),
        ],
    )


async def test_parallel_without_wave_barrier(monkeypatch):
    import operations as dag

    slow_started = asyncio.Event()
    b_completed = asyncio.Event()
    original = dag.perform

    async def perform(n, *args, **kw):
        if n.id == "slow":
            slow_started.set()
            await asyncio.wait_for(b_completed.wait(), 2)
        if n.id == "b":
            await asyncio.wait_for(slow_started.wait(), 2)
            b_completed.set()
        return await original(n, *args, **kw)

    monkeypatch.setattr(dag, "perform", perform)
    status, steps = await run(parallel())
    assert status == "success"
    assert steps["merge"]["input"] == ["first", "second"]


async def test_failure_blocks_required_dependents_only():
    g = parallel()
    g.nodes[1] = Node(**node("slow", "extract", "missing"))
    status, steps = await run(g)
    assert status == "failed" and steps["slow"]["status"] == "failed"
    assert steps["b"]["result"] == "second"
    for k in ["a", "merge", "end"]:
        assert steps[k]["status"] == "blocked"


@pytest.mark.parametrize(
    "case", ["missing_port", "duplicate_input", "ambiguous_var", "cycle", "non_ancestor"]
)
def test_invalid_graph(case):
    g = fork()
    if case == "missing_port":
        g.edges[2].sourceHandle = "out"
    if case == "duplicate_input":
        g.edges[4].targetHandle = "a"
    if case == "ambiguous_var":
        g.nodes[3] = Node(**node("yes", "set", "7", key="total"))
    if case == "cycle":
        g.edges[0].source = "join"
    if case == "non_ancestor":
        g.nodes[4].value = "{{ nodes.yes.output }}"
    with pytest.raises(ValueError):
        validate(g)


def test_expressions():
    ctx = {"input": {"x": False, "items": [2, 3]}}
    assert render("{{ input.x }}", ctx) is False
    assert render("{{ input.items }}", ctx) == [2, 3]
    assert render("第一个 {{ input.items.0 }}", ctx) == "第一个 2"
    for bad in ["{{ input.unknown }}", "{{ input.items[1] }}", "{{ 1+1 }}", "{{ input"]:
        with pytest.raises(ValueError):
            render(bad, ctx)


async def test_filter_then_template():
    g = graph(
        [
            node("v", "set", '[{"price":0},{"price":10}]', key="items"),
            node("source", "template", "{{ vars.items }}"),
            node("f", "filter", "5", path="price", op="gt"),
            node("text", "template", "结果 {{ nodes.f.output.0.price }}"),
        ],
        [("start", "v"), ("v", "source"), ("source", "f"), ("f", "text"), ("text", "end")],
    )
    status, steps = await run(g)
    assert status == "success"
    assert steps["end"]["result"] == "结果 10"


async def test_inactive_merge_skips_without_deadlock():
    g = graph(
        [
            node("test", "if", "{}", path="input"),
            node("left", "delay", "10"),
            node("right", "delay", "10"),
            node("m", "merge"),
            node("other", "output"),
        ],
        [
            ("start", "test"),
            ("test:true", "end"),
            ("test:false", "left"),
            ("test:false", "right"),
            ("left", "m:a"),
            ("right", "m:b"),
            ("m", "other"),
        ],
    )
    state, records = await run(g)
    assert state == "success"
    assert records["m"]["status"] == records["other"]["status"] == "skipped"


async def test_only_transient_get_retries():
    from engine import TransientError
    from operations import attempt

    calls = []

    async def report(i):
        calls.append(i)

    async def fail(address):
        raise TransientError("503")

    async def invalid(address):
        raise ValueError("404")

    n = Node(**node("http", "http", "/demo/orders", retries=1))
    with pytest.raises(TransientError):
        await attempt(n, {"input": {}}, fail, report)
    assert calls == [1, 2]
    calls.clear()
    with pytest.raises(ValueError, match="404"):
        await attempt(n, {"input": {}}, invalid, report)
    assert calls == [1]
