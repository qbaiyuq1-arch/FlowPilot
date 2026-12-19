"""Explicitly trusted Chat Completions endpoints; secrets never enter workflow graphs."""

import asyncio
import json
import os
import threading
from pathlib import Path
from uuid import uuid4

import httpx
from cryptography.fernet import Fernet, InvalidToken
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, SecretStr
from sqlalchemy import select

from db import ROOT, db, providers, releases
from engine import MAX_BYTES, Name

router = APIRouter(prefix="/api/providers")
key_path = Path(os.getenv("FLOWPILOT_KEY_FILE", ROOT / ".local" / "credentials.key"))
lock = threading.Lock()


def allowed(base):
    try:
        url = httpx.URL(base)
    except httpx.InvalidURL:
        return False
    return (
        not url.userinfo
        and not url.query
        and not url.fragment
        and bool(url.host)
        and (
            url.scheme == "https"
            or (url.scheme == "http" and url.host in {"127.0.0.1", "::1", "localhost"})
        )
    )


endpoints = {
    b
    for item in os.getenv("AI_BASE_URLS", "").split(",")
    if (b := item.strip().rstrip("/")) and allowed(b)
}


def vault(create=False):
    with lock:
        if create and not key_path.exists():
            with db.connect() as conn:
                if conn.scalar(select(providers.c.id).where(providers.c.ciphertext.is_not(None))):
                    raise ValueError("请先恢复原有主密钥")
            key_path.parent.mkdir(parents=True, exist_ok=True)
            with os.fdopen(
                os.open(key_path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "wb"
            ) as file:
                file.write(Fernet.generate_key())
        return Fernet(key_path.read_bytes())


class Connection(BaseModel):
    name: Name
    base: str
    secret: SecretStr = SecretStr("")


@router.get("")
def connections():
    with db.connect() as conn:
        items = (
            conn.execute(
                select(
                    providers.c.id,
                    providers.c.name,
                    providers.c.base,
                    providers.c.ciphertext.is_not(None).label("secured"),
                ).order_by(providers.c.name)
            )
            .mappings()
            .all()
        )
    return {"bases": sorted(endpoints), "items": items}


@router.post("", status_code=201)
def create(connection: Connection):
    base = connection.base.strip().rstrip("/")
    key = connection.secret.get_secret_value().strip()
    if (
        base not in endpoints
        or not connection.name.strip()
        or (key and not 8 <= len(key) <= 4096)
        or any(not 33 <= ord(c) <= 126 for c in key)
    ):
        raise HTTPException(422, "请核对名称与地址；密钥须为 8–4096 位可见 ASCII 字符或留空")
    pid = uuid4().hex
    try:
        # Bind the secret to both the provider ID and the exact authorized URL.
        encrypted = (
            vault(True).encrypt(json.dumps([pid, base, key]).encode()).decode() if key else None
        )
    except (OSError, ValueError) as exc:
        raise HTTPException(503, "主密钥不可用，请核对密钥文件") from exc
    with db.begin() as conn:
        conn.execute(
            providers.insert().values(id=pid, name=connection.name, base=base, ciphertext=encrypted)
        )
    return {"id": pid}


@router.delete("/{pid}", status_code=204)
def delete(pid: str):
    with db.begin() as conn:
        if not conn.scalar(select(providers.c.id).where(providers.c.id == pid).with_for_update()):
            raise HTTPException(404, "模型连接不存在")
        if conn.scalar(
            select(releases.c.flow).where(
                releases.c.snapshot.contains({"nodes": [{"kind": "ai", "provider": pid}]})
            )
        ):
            raise HTTPException(409, "已发布流程正在使用，先停用或更新发布版")
        conn.execute(providers.delete().where(providers.c.id == pid))


def resolve(pid):
    with db.connect() as conn:
        row = conn.execute(select(providers).where(providers.c.id == pid)).mappings().first()
    if not row or row["base"] not in endpoints:
        raise ValueError("模型连接已删除或未授权")
    if not row["ciphertext"]:
        return row["base"], ""
    try:
        identity, base, key = json.loads(vault().decrypt(row["ciphertext"].encode()))
        if identity != pid or base != row["base"]:
            raise ValueError
        return base, key
    except (InvalidToken, OSError, ValueError) as exc:
        raise ValueError("无法解密模型凭据，请核对主密钥") from exc


async def complete(pid, model, prompt):
    base, secret = await asyncio.to_thread(resolve, pid)
    headers = {"Accept-Encoding": "identity"}
    if secret:
        headers["Authorization"] = "Bearer " + secret
    body = {
        "model": model.strip(),
        "stream": False,
        "messages": [{"role": "user", "content": prompt}],
    }
    try:
        async with (
            asyncio.timeout(60),
            httpx.AsyncClient(timeout=45, trust_env=False, follow_redirects=False) as client,
        ):
            async with client.stream(
                "POST", base + "/chat/completions", headers=headers, json=body
            ) as response:
                if not response.is_success:
                    raise ValueError(f"模型服务返回 HTTP {response.status_code}")
                if response.headers.get("content-encoding", "identity").lower() != "identity":
                    raise ValueError("模型服务仅支持未压缩响应")
                data = bytearray()
                async for part in response.aiter_raw():
                    data.extend(part)
                    if len(data) > MAX_BYTES:
                        raise ValueError("模型响应超过 256 KiB")
    except (TimeoutError, httpx.TimeoutException) as exc:
        raise ValueError("模型请求超时") from exc
    except httpx.HTTPError as exc:
        raise ValueError("模型连接失败") from exc
    try:
        text = json.loads(data)["choices"][0]["message"]["content"]
        if not isinstance(text, str):
            raise ValueError
    except (ValueError, KeyError, IndexError, TypeError, RecursionError) as exc:
        raise ValueError("模型响应缺少有效文本") from exc
    return text.replace(secret, "[REDACTED]") if secret else text
