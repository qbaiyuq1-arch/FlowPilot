import asyncio
import json
import operator
from dataclasses import dataclass

from engine import MAX_BYTES, TOKEN, Node, TransientError, check_config, extract, references


def bounded(value):
    try:
        raw = json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
        if len(raw.encode()) > MAX_BYTES or "\\u0000" in raw:
            raise ValueError
    except (ValueError, RecursionError) as exc:
        raise ValueError("数据不是有效 JSON 或超过 256 KiB") from exc
    return raw


def render(text, context):
    references(text)
    match = TOKEN.fullmatch(text.strip())
    if match:
        return extract(context, match[1])
    parts = []
    size = offset = 0
    for match in TOKEN.finditer(text):
        item = extract(context, match[1])
        chunk = item if isinstance(item, str) else bounded(item)
        size += len(chunk.encode())
        if size > MAX_BYTES:
            raise ValueError("模板输出超过 256 KiB")
        parts.extend((text[offset : match.start()], chunk))
        offset = match.end()
    return "".join(parts) + text[offset:]


def literal(text, context):
    if "{{" in text:
        return render(text, context)
    try:
        value = json.loads(text, parse_constant=str)
    except json.JSONDecodeError:
        return text
    bounded(value)
    return value


def matches(left, op, right):
    if op == "contains":
        if isinstance(left, str) and isinstance(right, str):
            return right in left
        if isinstance(left, list):
            return any(matches(v, "eq", right) for v in left)
        raise ValueError("包含仅适用于文本或数组")
    numeric = all(type(v) in (int, float) for v in (left, right))
    if op in ("eq", "ne"):
        same = (numeric or type(left) is type(right)) and left == right
        return same if op == "eq" else not same
    if not numeric:
        raise ValueError("大小比较需要两个数字")
    return {"lt": operator.lt, "le": operator.le, "gt": operator.gt, "ge": operator.ge}[op](
        left, right
    )


@dataclass
class Result:
    value: object
    branch: str | None = None


async def perform(n: Node, context, request):
    check_config(n)
    value = context["input"]
    branch = None
    if n.kind == "http":
        value = await request(n.value)
    elif n.kind == "ai":
        from models_api import complete

        prompt = render(n.value, context)
        bounded(prompt)
        value = await complete(
            n.provider, n.model, prompt if isinstance(prompt, str) else bounded(prompt)
        )
    elif n.kind == "extract":
        value = extract(value, n.value)
    elif n.kind == "set":
        value = literal(n.value, context)
    elif n.kind == "template":
        value = render(n.value, context)
    elif n.kind == "delay":
        await asyncio.sleep(int(n.value) / 1000)
    elif n.kind == "if":
        verdict = matches(extract(context, n.path or "input"), n.op, literal(n.value, context))
        branch = "true" if verdict else "false"
    elif n.kind == "filter":
        if not isinstance(value, list):
            raise ValueError("过滤节点需要数组输入")
        right = literal(n.value, context)
        value = [v for v in value if matches(extract(v, n.path) if n.path else v, n.op, right)]
    elif n.kind == "merge" and not isinstance(value, list):
        raise ValueError("合并节点需要按端口排列的数组")
    bounded(value)
    return Result(value, branch)


async def attempt(n, context, request, notify):
    retries = n.retries if n.kind == "http" else 0
    for i in range(retries + 1):
        await notify(i + 1)
        try:
            return await perform(n, context, request)
        except TransientError:
            if i >= retries:
                raise
            await asyncio.sleep(0.25 * (2**i))
        except ValueError:
            raise
        except Exception as exc:
            # Preserve cancellation (BaseException); do not leak dependency messages.
            raise ValueError(f"节点执行异常：{type(exc).__name__}") from exc
    raise RuntimeError("unreachable")
