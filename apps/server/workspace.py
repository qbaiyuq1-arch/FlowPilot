"""Restore immutable snapshots and exchange drafts without local bindings."""

from graphlib import CycleError, TopologicalSorter
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field, FiniteFloat, ValidationError
from sqlalchemy import func, select
from starlette.concurrency import run_in_threadpool

from automation import current_flow
from db import db, flows, releases, runs
from engine import MAX_BYTES, Edge, Graph, Key, Name, Node, wiring

router = APIRouter(prefix="/api/workflows")


class Restore(BaseModel, extra="forbid"):
    revision: int
    source: Literal["run", "release"]
    id: Key


@router.post("/{fid}/restore")
def restore(fid: str, data: Restore):
    with db.begin() as conn:
        current_flow(conn, fid, data.revision)
        table = releases if data.source == "release" else runs
        query = select(table.c.snapshot).where(table.c.flow == fid, table.c.id == data.id)
        snapshot = conn.scalar(query.with_for_update())
        if snapshot is None:
            raise HTTPException(404, "快照不存在或生效版本已更换，请刷新")
        return (
            conn.execute(
                flows.update()
                .where(flows.c.id == fid)
                .values(graph=snapshot, revision=data.revision + 1, updated=func.now())
                .returning(flows)
            )
            .mappings()
            .one()
        )


class PortableNode(Node, extra="forbid"):
    provider: None = None
    x: FiniteFloat = Field(ge=-1e6, le=1e6)
    y: FiniteFloat = Field(ge=-1e6, le=1e6)


class PortableEdge(Edge, extra="forbid"):
    pass


class PortableGraph(Graph, extra="forbid"):
    nodes: list[PortableNode] = Field(max_length=24)
    edges: list[PortableEdge] = Field(max_length=48)


class Template(BaseModel, extra="forbid"):
    schema_version: Literal[1]
    name: Name
    graph: PortableGraph


def check_template(doc: Template):
    try:
        _, _, inputs = wiring(doc.graph)
        # Disconnected components are valid drafts, cycles cannot be edited safely.
        TopologicalSorter({k: v.values() for k, v in inputs.items()}).prepare()
    except CycleError as exc:
        raise HTTPException(422, "模板存在环路") from exc
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.get("/{fid}/template")
def export_template(fid: str, revision: int):
    with db.begin() as conn:
        row = current_flow(conn, fid, revision)
    graph = Graph.model_validate(row["graph"]).model_dump(
        exclude={"nodes": {"__all__": {"provider"}}}
    )
    try:
        doc = Template(schema_version=1, name=row["name"], graph=graph)
    except ValidationError as exc:
        raise HTTPException(422, "模板节点位置超出范围，请先自动布局") from exc
    check_template(doc)
    content = doc.model_dump_json(exclude_none=True).encode()
    if len(content) > MAX_BYTES:
        raise HTTPException(413, "模板不能超过 256 KiB")
    return Response(
        content,
        media_type="application/json; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="flowpilot.json"'},
    )


def create_copy(doc: Template):
    with db.begin() as conn:
        return (
            conn.execute(
                flows.insert()
                .values(id=uuid4().hex, name=doc.name, graph=doc.graph.model_dump(), revision=1)
                .returning(flows)
            )
            .mappings()
            .one()
        )


@router.post("/import", status_code=201)
async def import_template(request: Request):
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > MAX_BYTES:
            raise HTTPException(413, "模板不能超过 256 KiB")
        data.extend(chunk)
    try:
        doc = Template.model_validate_json(data, strict=True)
        fields = [
            doc.name,
            *(s for n in doc.graph.nodes for s in n.model_dump().values() if isinstance(s, str)),
        ]
        if not doc.name.strip() or any("\x00" in s for s in fields):
            raise ValueError
    except ValueError as exc:
        raise HTTPException(422, "不是有效的 FlowPilot v1 模板，请检查字段和格式") from exc
    check_template(doc)
    return await run_in_threadpool(create_copy, doc)
