import asyncio
from time import perf_counter

from engine import Graph, Node
from operations import attempt, bounded


async def dispatch(graph: Graph, order: list[Node], report, request=None, payload=None):
    incoming = {n.id: [] for n in order}
    for edge in sorted(graph.edges, key=lambda e: e.targetHandle):
        incoming[edge.target].append(edge)

    pending = {}
    outputs = {}
    variables = {}
    slots = asyncio.Semaphore(4)

    async def step(index, n):
        # All predecessor tasks already exist because order is topological.
        selected = []
        failed = False
        for edge in incoming[n.id]:
            state = await pending[edge.source]
            if state in ("failed", "blocked"):
                failed = True
            elif state == "success":
                source = outputs[edge.source]
                if (source.branch or "out") == edge.sourceHandle:
                    selected.append(source.value)
        if failed or (not selected and n.kind != "manual"):
            state = "blocked" if failed else "skipped"
            await report(index, n, status=state, ms=0)
            return state

        value = (
            selected
            if n.kind == "merge"
            else selected[0]
            if selected
            else payload
            if payload is not None
            else {}
        )
        async with slots:
            start = perf_counter()
            try:
                bounded(value)
                ctx = {
                    "input": value,
                    "vars": variables,
                    "nodes": {k: {"output": v.value} for k, v in outputs.items()},
                }

                async def notify(count):
                    await report(index, n, status="running", input=value, attempts=count)

                result = await attempt(n, ctx, request, notify)
            except (ValueError, RecursionError) as exc:
                await report(
                    index,
                    n,
                    status="failed",
                    error=str(exc)[:500],
                    ms=round((perf_counter() - start) * 1000),
                )
                return "failed"
            outputs[n.id] = result
            if n.kind == "set":
                variables[n.key] = result.value
            await report(
                index,
                n,
                status="success",
                result=result.value,
                branch=result.branch,
                ms=round((perf_counter() - start) * 1000),
            )
            return "success"

    async with asyncio.TaskGroup() as tasks:
        for i, n in enumerate(order):
            pending[n.id] = tasks.create_task(step(i, n))
    return "failed" if any(t.result() == "failed" for t in pending.values()) else "success"
