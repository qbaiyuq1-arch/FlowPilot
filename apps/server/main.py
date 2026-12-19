import asyncio
import secrets
from contextlib import asynccontextmanager
from uuid import uuid4

from fastapi import FastAPI, HTTPException, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from sqlalchemy import func, select

from db import ROOT, db, flows, runs, steps
from engine import Graph, Name, validate
from runner import ACTIVE, ALLOWED, ORIGIN, interrupt, jobs, listeners, schedule

SESSION = secrets.token_urlsafe(32)
HOST = ORIGIN.split("//")[1]
admission = asyncio.Lock()


@asynccontextmanager
async def lifespan(app):
    await asyncio.to_thread(interrupt)
    yield
    pending = list(jobs)
    for job in pending:
        job.cancel()
    await asyncio.gather(*pending, return_exceptions=True)
    db.dispose()


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


def local(req):
    headers = req.headers
    return (
        headers.get("host") == HOST
        and headers.get("origin", ORIGIN) == ORIGIN
        and headers.get("sec-fetch-site", "none") in ("none", "same-origin")
    )


@app.middleware("http")
async def guard(request: Request, call_next):
    if not local(request):
        return JSONResponse({"detail": "来源未授权"}, 403)
    if (
        request.url.path.startswith("/api/")
        and request.url.path != "/api/session"
        and request.cookies.get("fp_session") != SESSION
    ):
        return JSONResponse({"detail": "会话已过期，请刷新"}, 401)
    res = await call_next(request)
    res.headers["X-Frame-Options"] = "DENY"
    res.headers["Cache-Control"] = "no-store"
    return res


@app.get("/api/session")
def session(response: Response):
    response.set_cookie("fp_session", SESSION, httponly=True, samesite="strict")
    return {"origins": sorted(ALLOWED)}


@app.get("/demo/orders")
async def demo():
    await asyncio.sleep(0.45)
    return {
        "data": {
            "total": 128,
            "currency": "CNY",
            "items": [{"name": "手冲咖啡", "count": 76}, {"name": "拿铁", "count": 52}],
        }
    }


class Draft(BaseModel):
    name: Name
    graph: Graph
    revision: int = 0


class Version(BaseModel):
    revision: int


def lookup(conn, query):
    row = conn.execute(query).mappings().first()
    if not row:
        raise HTTPException(404, "记录不存在")
    return dict(row)


@app.get("/api/workflows")
def listing():
    with db.connect() as conn:
        return (
            conn.execute(
                select(flows.c.id, flows.c.name, flows.c.revision).order_by(flows.c.updated.desc())
            )
            .mappings()
            .all()
        )


@app.get("/api/workflows/{fid}")
def load(fid: str):
    with db.connect() as conn:
        return lookup(conn, select(flows).where(flows.c.id == fid))


@app.post("/api/workflows")
def create(doc: Draft):
    with db.begin() as conn:
        return lookup(
            conn,
            flows.insert()
            .values(id=uuid4().hex, graph=doc.graph.model_dump(), name=doc.name, revision=1)
            .returning(flows),
        )


@app.put("/api/workflows/{fid}")
def save(fid: str, doc: Draft):
    with db.begin() as conn:
        stmt = (
            flows.update()
            .where(flows.c.id == fid, flows.c.revision == doc.revision)
            .values(
                graph=doc.graph.model_dump(),
                name=doc.name,
                updated=func.now(),
                revision=doc.revision + 1,
            )
        )
        row = conn.execute(stmt.returning(flows)).mappings().first()
        if not row:
            raise HTTPException(409, "版本已变化，请刷新后重试")
        return dict(row)


@app.delete("/api/workflows/{fid}", status_code=204)
def remove(fid: str):
    with db.begin() as conn:
        lookup(conn, select(flows.c.id).where(flows.c.id == fid).with_for_update())
        if conn.scalar(select(runs.c.id).where(runs.c.flow == fid, runs.c.status.in_(ACTIVE))):
            raise HTTPException(409, "运行中不可删除")
        conn.execute(flows.delete().where(flows.c.id == fid))


def prepare(fid, rev):
    with db.begin() as conn:
        flow = lookup(conn, select(flows).where(flows.c.id == fid).with_for_update())
        if rev != flow["revision"]:
            raise HTTPException(409, "版本已变化，请刷新后重试")
        try:
            order = validate(Graph(**flow["graph"]))
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        rid = uuid4().hex
        conn.execute(
            runs.insert().values(
                id=rid, flow=fid, revision=rev, snapshot=flow["graph"], status="queued"
            )
        )
        return rid, order


@app.post("/api/workflows/{fid}/runs", status_code=202)
async def start(fid: str, version: Version):
    # Reserve capacity and enqueue atomically across concurrent HTTP requests.
    async with admission:
        if len(jobs) >= 16:
            raise HTTPException(429, "等待队列已满")
        rid, order = await asyncio.to_thread(prepare, fid, version.revision)
        schedule(rid, order)
    return {"id": rid}


@app.get("/api/workflows/{fid}/runs")
def history(fid: str):
    with db.connect() as conn:
        return (
            conn.execute(
                select(runs.c.id, runs.c.started, runs.c.revision, runs.c.status, runs.c.ms)
                .where(runs.c.flow == fid)
                .order_by(runs.c.started.desc())
                .limit(30)
            )
            .mappings()
            .all()
        )


@app.get("/api/runs/{rid}")
def details(rid: str):
    with db.connect() as conn:
        row = lookup(conn, select(runs).where(runs.c.id == rid))
        row["steps"] = (
            conn.execute(select(steps).where(steps.c.run == rid).order_by(steps.c.position))
            .mappings()
            .all()
        )
        return row


def current(rid):
    with db.connect() as conn:
        return conn.scalar(select(runs.c.status).where(runs.c.id == rid))


@app.websocket("/api/events/{rid}")
async def events(ws: WebSocket, rid: str):
    if not local(ws) or ws.cookies.get("fp_session") != SESSION:
        await ws.close(code=1008)
        return
    await ws.accept()
    queue = asyncio.Queue()
    listeners.setdefault(rid, set()).add(queue)
    try:
        item = {"status": await asyncio.to_thread(current, rid)}
        while True:
            await ws.send_json(item)
            if not item.get("node") and item["status"] not in ACTIVE:
                break
            item = await asyncio.wait_for(queue.get(), timeout=30)
        await ws.close()
    except (WebSocketDisconnect, TimeoutError):
        pass
    finally:
        listeners[rid].discard(queue)
        if not listeners[rid]:
            del listeners[rid]


app.mount("/", StaticFiles(directory=ROOT / "apps/web/dist", html=True, check_dir=False))
