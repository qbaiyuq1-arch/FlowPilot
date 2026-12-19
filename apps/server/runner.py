import asyncio
import logging
import os
from time import perf_counter

from db import db, runs, steps
from engine import Node, extract, fetch

ORIGIN = "http://127.0.0.1:" + os.getenv("FLOWPILOT_PORT", "8000")
ALLOWED = {x.strip().rstrip("/") for x in os.getenv("HTTP_ORIGINS", "").split(",") if x.strip()}
ACTIVE = ("running", "queued")
limit = asyncio.Semaphore(3)
jobs: set[asyncio.Task] = set()
listeners: dict[str, set[asyncio.Queue]] = {}
logger = logging.getLogger(__name__)


def interrupt():
    with db.begin() as conn:
        for table in (runs, steps):
            conn.execute(
                table.update().where(table.c.status.in_(ACTIVE)).values(status="interrupted")
            )


def write(stmt):
    with db.begin() as conn:
        conn.execute(stmt)


async def record(rid, stmt, status, node=None):
    await asyncio.to_thread(write, stmt)
    for queue in listeners.get(rid, ()):
        queue.put_nowait({"node": node, "status": status})


async def execute(rid: str, order: list[Node]):
    start = perf_counter()
    row = runs.update().where(runs.c.id == rid)
    final = "failed"
    try:
        async with limit:
            await record(rid, row.values(status="running"), "running")
            value = {}
            for index, node in enumerate(order):
                await record(
                    rid,
                    steps.insert().values(run=rid, position=index, node=node.id, status="running"),
                    "running",
                    node.id,
                )
                tick = perf_counter()
                error = None
                try:
                    if node.kind == "http":
                        value = await fetch(node.value, ALLOWED, ORIGIN)
                    elif node.kind == "extract":
                        value = extract(value, node.value)
                except ValueError as exc:
                    error = str(exc)
                ms = round((perf_counter() - tick) * 1000)
                status = "failed" if error else "success"
                stmt = steps.update().where(steps.c.run == rid, steps.c.position == index)
                await record(
                    rid,
                    stmt.values(status=status, result=None if error else value, ms=ms, error=error),
                    status,
                    node.id,
                )
                if error:
                    break
            else:
                final = "success"
    except asyncio.CancelledError:
        final = "interrupted"
        raise
    except Exception as exc:
        logger.error("Run %s failed: %s", rid, type(exc).__name__)
    finally:
        if final != "success":
            await asyncio.to_thread(
                write,
                steps.update()
                .where(steps.c.run == rid, steps.c.status == "running")
                .values(status=final),
            )
        await record(
            rid, row.values(status=final, ms=round((perf_counter() - start) * 1000)), final
        )


def schedule(rid, order):
    task = asyncio.create_task(execute(rid, order))
    jobs.add(task)
    task.add_done_callback(jobs.discard)
