import asyncio
import json
import re
from typing import Annotated, Literal

import httpx
from pydantic import BaseModel, ConfigDict, Field, FiniteFloat, JsonValue, TypeAdapter

Key = Annotated[str, Field(pattern=r"^[a-zA-Z0-9_-]{1,80}$")]
Name = Annotated[str, Field(min_length=1, max_length=80)]
MAX_BYTES = 256 * 1024


class Node(BaseModel):
    id: Key
    kind: Literal[
        "manual",
        "http",
        "extract",
        "output",
        "if",
        "merge",
        "set",
        "template",
        "filter",
        "delay",
        "ai",
        "export",
    ]
    name: Name
    x: FiniteFloat
    y: FiniteFloat
    value: str = Field(default="", max_length=2048)
    key: str = Field(default="", max_length=64)
    path: str = Field(default="", max_length=256)
    op: Literal["eq", "ne", "gt", "ge", "lt", "le", "contains"] = "eq"
    retries: int = Field(default=0, ge=0, le=2)
    provider: Key | None = None
    model: str = Field(default="", max_length=120)
    format: Literal["json", "txt", "md"] = "json"


class Edge(BaseModel):
    source: Key
    target: Key
    sourceHandle: Literal["out", "true", "false"]
    targetHandle: Literal["in", "a", "b", "c", "d"]


class Graph(BaseModel):
    nodes: list[Node] = Field(max_length=24)
    edges: list[Edge] = Field(max_length=48)


TOKEN = re.compile(r"\{\{\s*([A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*)\s*\}\}")


def references(text):
    if "{{" in TOKEN.sub("", text):
        raise ValueError("表达式格式错误，仅支持变量路径")
    return [m[1] for m in TOKEN.finditer(text)]


def check_config(n: Node):
    if n.kind == "ai" and (not n.provider or not n.model.strip() or not n.value.strip()):
        raise ValueError("请选择模型连接，并填写模型名称与提示词")
    if n.kind in ("if", "filter") and n.path and not re.fullmatch(r"[\w-]+(?:\.[\w-]+)*", n.path):
        raise ValueError("条件字段格式错误，请使用点号路径")
    if n.kind in ("http", "extract", "template") and not n.value.strip():
        raise ValueError(f"{n.name} 缺少参数")
    if n.kind == "set" and not re.fullmatch(r"[a-zA-Z_][a-zA-Z0-9_]*", n.key):
        raise ValueError("变量名须以字母或下划线开头，仅含字母、数字和下划线")
    if n.kind == "delay" and (
        not re.fullmatch("[0-9]{1,5}", n.value) or not 1 <= int(n.value) <= 30000
    ):
        raise ValueError("延迟须在 1 至 30000 毫秒之间")


def wiring(graph: Graph):
    nodes = {n.id: n for n in graph.nodes}
    if len(nodes) != len(graph.nodes):
        raise ValueError("节点 ID 重复")
    outgoing = {k: [] for k in nodes}
    incoming = {k: {} for k in nodes}
    for edge in graph.edges:
        a, b = edge.source, edge.target
        if (
            a not in nodes
            or b not in nodes
            or nodes[a].kind in ("output", "export")
            or nodes[b].kind == "manual"
        ):
            raise ValueError("连线端点或方向无效")
        if (nodes[a].kind == "if") != (edge.sourceHandle != "out") or (
            nodes[b].kind == "merge"
        ) != (edge.targetHandle != "in"):
            raise ValueError("连线与节点端口不匹配")
        if edge.targetHandle in incoming[b]:
            raise ValueError("一个输入端口只能接收一条连线")
        incoming[b][edge.targetHandle] = a
        outgoing[a].append(edge)
    return nodes, outgoing, incoming


def validate(graph: Graph) -> list[Node]:
    nodes, outgoing, incoming = wiring(graph)
    starts = [n for n in graph.nodes if n.kind == "manual"]
    if len(starts) != 1 or not any(n.kind in ("output", "export") for n in graph.nodes):
        raise ValueError("需要一个手动触发节点和至少一个输出节点")
    counts = {k: len(v) for k, v in incoming.items()}
    for n in graph.nodes:
        check_config(n)
        if n.kind != "manual" and counts[n.id] < (2 if n.kind == "merge" else 1):
            raise ValueError(f"{n.name} 缺少输入连线")
        if n.kind not in ("output", "export") and not outgoing[n.id]:
            raise ValueError(f"{n.name} 未连接下游节点")
        if n.kind == "if" and {e.sourceHandle for e in outgoing[n.id]} != {"true", "false"}:
            raise ValueError("条件节点需要连接是、否两个出口")

    # One bit per possible combination of IF decisions. A reference is safe if
    # its producer runs in every combination that activates its consumer.
    gates = [n.id for n in graph.nodes if n.kind == "if"]
    if len(gates) > 16:
        raise ValueError("条件节点超过 16 个")
    width = 1 << len(gates)
    truth = {}
    for i, key in enumerate(gates):
        block = 1 << i
        truth[key] = int(("1" * block + "0" * block) * (width // (2 * block)), 2)
    active = dict.fromkeys(nodes, 0)
    active[starts[0].id] = (1 << width) - 1
    order = list(starts)
    ancestors = {}
    variables = {}
    for n in order:
        parents = set(incoming[n.id].values())
        upstream = parents.union(*(ancestors[p] for p in parents))
        ancestors[n.id] = upstream
        refs = references(n.value) if n.kind in {"set", "template", "if", "filter", "ai"} else []
        if n.kind == "if" and n.path:
            refs.append(n.path)
        for ref in refs:
            parts = ref.split(".")
            if parts[0] == "input":
                continue
            producer = None
            if parts[0] == "vars" and len(parts) > 1:
                producer = variables.get(parts[1])
            elif parts[0] == "nodes" and len(parts) > 2 and parts[2] == "output":
                producer = parts[1]
            if producer not in upstream:
                raise ValueError(f"{n.name} 引用了不可用的上游字段：{ref}")
            if active[n.id] & ~active[producer]:
                raise ValueError(f"{n.name} 引用的 {ref} 可能被跳过，请改用合并结果")
        if n.kind == "set":
            if n.key in variables:
                raise ValueError(f"变量名重复：{n.key}")
            variables[n.key] = n.id
        for edge in outgoing[n.id]:
            mask = active[n.id]
            if n.kind == "if":
                mask &= truth[n.id] if edge.sourceHandle == "true" else ~truth[n.id]
            active[edge.target] |= mask
            counts[edge.target] -= 1
            if counts[edge.target] == 0:
                order.append(nodes[edge.target])
    if len(order) != len(nodes):
        raise ValueError("存在断开的节点或环路")
    return order


def extract(value, path: str):
    for key in path.split("."):
        if key and isinstance(value, dict) and key in value:
            value = value[key]
        elif isinstance(value, list) and re.fullmatch(r"[0-9]{1,8}", key) and int(key) < len(value):
            value = value[int(key)]
        else:
            raise ValueError(f"找不到 JSON 路径：{path}")
    return value


json_value = TypeAdapter(JsonValue, config=ConfigDict(allow_inf_nan=False))


class TransientError(ValueError):
    """Retryable errors for explicitly opted-in GET requests."""


async def fetch(address: str, allowed: set[str], origin: str):
    try:
        demo = address == "/demo/orders"
        url = httpx.URL(origin + address if demo else address)
        base = str(url.copy_with(path="/", query=None, fragment=None)).rstrip("/")
        if (
            url.scheme not in ("http", "https")
            or url.userinfo
            or url.query
            or url.fragment
            or not demo
            and base not in allowed
        ):
            raise ValueError("仅支持示例或已授权来源的公开 GET 地址，不可附带凭据、查询或片段")
        async with asyncio.timeout(12), httpx.AsyncClient(trust_env=False, timeout=8) as client:
            async with client.stream(
                "GET", url, headers={"Accept-Encoding": "identity"}
            ) as response:
                if response.status_code in (429, 500, 502, 503, 504):
                    raise TransientError(f"请求返回 HTTP {response.status_code}")
                if not response.is_success:
                    raise ValueError(f"请求返回 HTTP {response.status_code}，不跟随重定向")
                if response.headers.get("content-encoding", "identity").lower() != "identity":
                    raise ValueError("仅支持未压缩 JSON")
                content = bytearray()
                async for part in response.aiter_raw():
                    content.extend(part)
                    if len(content) > MAX_BYTES:
                        raise ValueError("响应超过 256 KiB")
        try:
            data = json_value.validate_json(bytes(content))
            if "\\u0000" in json.dumps(data, allow_nan=False):
                raise ValueError
            return data
        except (ValueError, RecursionError) as exc:
            raise ValueError("响应不是支持的 JSON") from exc
    except (TimeoutError, httpx.TimeoutException) as exc:
        raise TransientError("HTTP 请求超时") from exc
    except httpx.NetworkError as exc:
        raise TransientError("HTTP 网络异常") from exc
    except (httpx.HTTPError, httpx.InvalidURL) as exc:
        raise ValueError("请求失败，请检查地址和网络") from exc
