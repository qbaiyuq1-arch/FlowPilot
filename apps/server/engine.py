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
    kind: Literal["manual", "http", "extract", "output"]
    name: Name
    x: FiniteFloat
    y: FiniteFloat
    value: str = Field(default="", max_length=2048)


class Edge(BaseModel):
    source: Key
    target: Key
    sourceHandle: Literal["out"]
    targetHandle: Literal["in"]


class Graph(BaseModel):
    nodes: list[Node] = Field(max_length=24)
    edges: list[Edge] = Field(max_length=24)


def validate(graph: Graph) -> list[Node]:
    nodes = {n.id: n for n in graph.nodes}
    if len(nodes) != len(graph.nodes):
        raise ValueError("节点 ID 重复")
    starts = [n for n in graph.nodes if n.kind == "manual"]
    if len(starts) != 1 or sum(n.kind == "output" for n in graph.nodes) != 1:
        raise ValueError("需要一个手动触发节点和一个输出节点")
    next_id, incoming = {}, set()
    for edge in graph.edges:
        a, b = edge.source, edge.target
        if (
            a not in nodes
            or b not in nodes
            or nodes[a].kind == "output"
            or nodes[b].kind == "manual"
        ):
            raise ValueError("连线端点或方向无效")
        if a in next_id or b in incoming:
            raise ValueError("当前版本每个端口只允许一条连线")
        next_id[a] = b
        incoming.add(b)
    order = []
    current = starts[0].id
    while current:
        node = nodes[current]
        if node.kind in ("http", "extract") and not node.value.strip():
            raise ValueError(f"{node.name} 缺少参数")
        order.append(node)
        current = next_id.get(current)
    if len(order) != len(nodes) or order[-1].kind != "output":
        raise ValueError("存在断开的节点或环路，请连接为一条完整链路")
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
        raise ValueError("HTTP 请求超时") from exc
    except (httpx.HTTPError, httpx.InvalidURL) as exc:
        raise ValueError("请求失败，请检查地址和网络") from exc
