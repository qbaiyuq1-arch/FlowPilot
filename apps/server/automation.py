"""One publication per flow. Claim a due tick and its queued run in one transaction."""

import asyncio
import hashlib
import json
import logging
import re
import secrets
from datetime import UTC, datetime, timedelta
from typing import Literal
from uuid import uuid4
from zoneinfo import ZoneInfo

from croniter import croniter
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import select

from db import db, flows, providers, releases, runs, steps
from engine import MAX_BYTES, Graph, validate
from operations import bounded
from runner import Job, jobs

router = APIRouter()
admission = asyncio.Lock()
logger = logging.getLogger(__name__)


class Publication(BaseModel):
    revision: int
    expected: str | None = None
    cron: str = Field(default="", max_length=100)
    zone: Literal["Asia/Shanghai", "UTC"] = "Asia/Shanghai"
    webhook: bool = False
    rotate: bool = False


def next_tick(expr, zone, now):
    if len(expr.split()) != 5 or not re.fullmatch(r"[0-9*/,\- ]+", expr):
        raise ValueError("需要五段数字 Cron 表达式")
    try:
        return croniter(expr, now.astimezone(ZoneInfo(zone))).get_next(datetime).astimezone(UTC)
    except (ValueError, OverflowError, KeyError) as exc:
        raise ValueError("Cron 表达式无效或找不到下一次执行时间") from exc


def read_release(conn, fid, lock=False):
    query = select(releases).where(releases.c.flow == fid)
    return conn.execute(query.with_for_update() if lock else query).mappings().first()


def public(row):
    if not row:
        return None
    return {
        **{
            k: row[k] for k in ("id", "revision", "cron", "zone", "next_due", "missed", "published")
        },
        "webhook": bool(row["hook_hash"]),
    }


def current_flow(conn, fid, rev):
    row = conn.execute(select(flows).where(flows.c.id == fid).with_for_update()).mappings().first()
    if not row:
        raise HTTPException(404, "工作流不存在")
    if row["revision"] != rev:
        raise HTTPException(409, "草稿已改变，请刷新")
    return row


def digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


@router.get("/api/workflows/{fid}/release")
def state(fid: str):
    with db.connect() as conn:
        return public(read_release(conn, fid))


@router.post("/api/workflows/{fid}/release")
def publish(fid: str, doc: Publication):
    expr = doc.cron.strip()
    if not expr and not doc.webhook:
        raise HTTPException(422, "至少启用一种触发方式")
    with db.begin() as conn:
        flow = current_flow(conn, fid, doc.revision)
        old = read_release(conn, fid, True)
        if (old and old["id"]) != doc.expected:
            raise HTTPException(409, "发布状态已变化，请重新打开面板")
        try:
            graph = Graph(**flow["graph"])
            validate(graph)
            due = next_tick(expr, doc.zone, datetime.now(UTC)) if expr else None
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        ids = {n.provider for n in graph.nodes if n.kind == "ai"}
        if ids:
            from models_api import endpoints

            available = conn.scalars(
                select(providers.c.id)
                .where(providers.c.id.in_(ids), providers.c.base.in_(endpoints))
                .order_by(providers.c.id)
                .with_for_update()
            ).all()
            if set(available) != ids:
                raise HTTPException(422, "请先配置已授权的模型连接")
        token = None
        hook_hash = None
        if doc.webhook:
            hook_hash = old and old["hook_hash"]
            if not hook_hash or doc.rotate:
                token = secrets.token_urlsafe(32)
                hook_hash = digest(token)
        if old:
            conn.execute(releases.delete().where(releases.c.flow == fid))
        row = (
            conn.execute(
                releases.insert()
                .values(
                    id=uuid4().hex,
                    flow=fid,
                    revision=doc.revision,
                    snapshot=flow["graph"],
                    cron=expr or None,
                    zone=doc.zone,
                    next_due=due,
                    hook_hash=hook_hash,
                )
                .returning(releases)
            )
            .mappings()
            .one()
        )
        return {**public(row), "token": token}


@router.delete("/api/workflows/{fid}/release", status_code=204)
def disable(fid: str, expected: str):
    with db.begin() as conn:
        if not conn.execute(
            releases.delete().where(releases.c.flow == fid, releases.c.id == expected)
        ).rowcount:
            raise HTTPException(409, "发布状态已变化，请刷新")


def enqueue(conn, fid, rev, snapshot, source, payload=None):
    graph = Graph(**snapshot)
    order = validate(graph)
    rid = uuid4().hex
    conn.execute(
        runs.insert().values(
            id=rid, flow=fid, revision=rev, snapshot=snapshot, status="queued", source=source
        )
    )
    conn.execute(
        steps.insert(),
        [dict(run=rid, position=i, node=n.id, status="queued") for i, n in enumerate(order)],
    )
    return rid, graph, order, payload


def prepare(fid, revision, source, payload, token):
    with db.begin() as conn:
        if source == "manual":
            row = current_flow(conn, fid, revision)
            try:
                return enqueue(conn, fid, revision, row["graph"], source, payload)
            except ValueError as exc:
                raise HTTPException(422, str(exc)) from exc
        conn.execute(select(flows.c.id).where(flows.c.id == fid).with_for_update())
        row = read_release(conn, fid, True)
        if (
            not row
            or not row["hook_hash"]
            or not secrets.compare_digest(digest(token), row["hook_hash"])
        ):
            raise HTTPException(401, "Webhook 未启用或令牌无效")
        return enqueue(conn, fid, row["revision"], row["snapshot"], source, payload)


async def submit(fid, revision, source, payload, token=""):
    async with admission:
        if len(jobs) >= 16:
            raise HTTPException(429, "等待队列已满")
        args = await asyncio.to_thread(prepare, fid, revision, source, payload, token)
        jobs[args[0]] = Job(*args)
        return {"id": args[0]}


@router.post("/hooks/{fid}", status_code=202)
async def hook(fid: str, request: Request):
    auth = request.headers.get("authorization", "")
    if not auth.startswith("Bearer ") or len(auth) != 50:
        raise HTTPException(401, "需要独立 Webhook 令牌")
    token = auth[7:]
    buf = bytearray()
    async for chunk in request.stream():
        if len(buf) + len(chunk) > MAX_BYTES:
            raise HTTPException(413, "请求超过 256 KiB")
        buf.extend(chunk)
    try:
        payload = json.loads(buf) if buf else {}
        if not isinstance(payload, dict) or token in bounded(payload):
            raise ValueError
    except (ValueError, RecursionError) as exc:
        raise HTTPException(422, "请提交有效的非敏感 JSON 对象") from exc
    return await submit(fid, None, "webhook", payload, token)


def claim_due(conn, fid, now, restart=False):
    conn.execute(select(flows.c.id).where(flows.c.id == fid).with_for_update())
    row = read_release(conn, fid, True)
    if not row or not row["next_due"] or row["next_due"] > now:
        return None
    changes = {"next_due": next_tick(row["cron"], row["zone"], now)}
    skip = restart or now - row["next_due"] >= timedelta(minutes=1)
    if skip:
        changes["missed"] = row["next_due"]
    conn.execute(releases.update().where(releases.c.flow == fid).values(**changes))
    if not skip:
        return enqueue(
            conn,
            fid,
            row["revision"],
            row["snapshot"],
            "cron",
            {"scheduled_at": row["next_due"].isoformat()},
        )


def due_ids(now):
    with db.connect() as conn:
        return conn.scalars(
            select(releases.c.flow).where(releases.c.next_due <= now).order_by(releases.c.next_due)
        ).all()


def claim(fid, now, restart=False):
    with db.begin() as conn:
        return claim_due(conn, fid, now, restart)


def skip_downtime():
    now = datetime.now(UTC)
    for fid in due_ids(now):
        claim(fid, now, True)


async def scheduler(stop):
    while not stop.is_set():
        try:
            for fid in await asyncio.to_thread(due_ids, datetime.now(UTC)):
                async with admission:
                    if stop.is_set() or len(jobs) >= 16:
                        break
                    args = await asyncio.to_thread(claim, fid, datetime.now(UTC))
                    if args:
                        jobs[args[0]] = Job(*args)
        except Exception as exc:
            logger.error("Scheduler tick failed: %s", type(exc).__name__)
        try:
            await asyncio.wait_for(stop.wait(), timeout=1)
        except TimeoutError:
            pass


@router.get("/api/runs/{rid}/export/{ext}")
def download(rid: str, ext: Literal["json", "txt", "md"], node: str | None = None):
    with db.connect() as conn:
        run = conn.execute(select(runs).where(runs.c.id == rid)).mappings().first()
        if not run or run["status"] != "success":
            raise HTTPException(409, "需要成功的运行记录")
        ids = [
            n["id"]
            for n in run["snapshot"]["nodes"]
            if n["kind"] in ("output", "export") and (node is None or n["id"] == node)
        ]
        results = dict(
            conn.execute(
                select(steps.c.node, steps.c.result)
                .where(steps.c.run == rid, steps.c.node.in_(ids), steps.c.status == "success")
                .order_by(steps.c.position)
            ).all()
        )
    if not results:
        raise HTTPException(404, "无可用输出")
    value = next(iter(results.values())) if len(results) == 1 else results
    text = (
        value
        if isinstance(value, str) and ext != "json"
        else json.dumps(value, ensure_ascii=False, indent=2)
    )
    return Response(
        text.encode(),
        media_type={
            "json": "application/json; charset=utf-8",
            "md": "text/markdown",
            "txt": "text/plain",
        }[ext],
        headers={
            "Content-Disposition": f'attachment; filename="flowpilot-{rid}.{ext}"',
            "X-Content-Type-Options": "nosniff",
        },
    )
