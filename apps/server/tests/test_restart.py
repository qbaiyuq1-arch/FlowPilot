import os
from uuid import uuid4

import pytest


@pytest.mark.skipif(not os.getenv("TEST_ORIGIN"), reason="requires PostgreSQL")
def test_restart_marks_abandoned_runs_without_replaying(monkeypatch):
    from contextlib import nullcontext
    from types import SimpleNamespace

    from sqlalchemy import select

    import runner
    from db import db, runs, steps

    # Isolate the simulated restart in a rolled-back transaction on fixture-only tables.
    with db.connect() as conn:
        conn.exec_driver_sql("CREATE TEMP TABLE runs (LIKE public.runs INCLUDING DEFAULTS)")
        conn.exec_driver_sql("CREATE TEMP TABLE steps (LIKE public.steps INCLUDING DEFAULTS)")
        rid = uuid4().hex
        conn.execute(
            runs.insert().values(id=rid, flow="demo", revision=1, status="running", snapshot={})
        )
        conn.execute(steps.insert().values(run=rid, node="http", position=0, status="running"))
        monkeypatch.setattr(runner, "db", SimpleNamespace(begin=lambda: nullcontext(conn)))
        runner.interrupt()
        assert conn.scalar(select(runs.c.status)) == "interrupted"
        assert conn.scalar(select(steps.c.status)) == "interrupted"
        conn.rollback()
