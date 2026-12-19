import asyncio
import logging
import os
from time import perf_counter

from dag import dispatch
from db import db, runs, steps
from engine import fetch

ORIGIN = "http://127.0.0.1:" + os.getenv("FLOWPILOT_PORT", "8000")
ALLOWED = {x.strip().rstrip("/") for x in os.getenv("HTTP_ORIGINS", "").split(",") if x.strip()}
ACTIVE = ("running", "queued")
limit = asyncio.Semaphore(3)
listeners: dict[str, set[asyncio.Queue]] = {}
logger = logging.getLogger(__name__)


def interrupt():
    with db.begin() as conn:
        for table in (runs, steps):
            conn.execute(
                table.update().where(table.c.status.in_(ACTIVE)).values(status="interrupted")
            )


async def request(address):
    return await fetch(address, ALLOWED, ORIGIN)


def write(*statements):
    with db.begin() as conn:
        for stmt in statements:
            conn.execute(stmt)


def publish(rid, status, node=None):
    for queue in listeners.get(rid, ()):
        queue.put_nowait({"node": node, "status": status})


async def persist(*stmts):
    # A cancelled to_thread call still commits. Drain it before terminal cleanup.
    commit = asyncio.create_task(asyncio.to_thread(write, *stmts))
    try:
        await asyncio.shield(commit)
    except asyncio.CancelledError:
        await commit
        raise


class Job:
    def __init__(self, rid, graph, order, payload=None):
        self.payload = payload
        self.id = rid
        self.graph = graph
        self.order = order
        self.row = runs.update().where(runs.c.id == rid)
        self.reason = None
        self.worker = asyncio.create_task(self.run())
        self.done = asyncio.create_task(self.finish())
        self.done.add_done_callback(lambda _: jobs.pop(rid, None))

    def stop(self, reason):
        if not self.worker.done() and self.reason is None:
            self.reason = reason
            self.worker.cancel()

    async def report(self, index, node, **values):
        stmt = steps.update().where(steps.c.run == self.id, steps.c.position == index)
        await persist(stmt.values(**values))
        publish(self.id, values["status"], node.id)

    async def run(self):
        async with limit:
            await persist(self.row.values(status="running"))
            publish(self.id, "running")
            return await dispatch(self.graph, self.order, self.report, request, self.payload)

    async def finish(self):
        start = perf_counter()
        try:
            final = await self.worker
        except asyncio.CancelledError:
            final = self.reason or "interrupted"
        except Exception as exc:
            logger.error("Run %s failed: %s", self.id, type(exc).__name__)
            final = "failed"
        cleanup = steps.update().where(steps.c.run == self.id, steps.c.status.in_(ACTIVE))
        await persist(
            cleanup.values(status=final),
            self.row.values(status=final, ms=round((perf_counter() - start) * 1000)),
        )
        publish(self.id, final)
        return final


jobs: dict[str, Job] = {}
