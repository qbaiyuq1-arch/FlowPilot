import httpx
import pytest

from engine import MAX_BYTES, fetch


@pytest.mark.parametrize(
    ("status", "body", "message"),
    [
        (302, b"", "302"),
        (404, b"", "404"),
        (200, b"not JSON", "JSON"),
        (200, b"n" * (MAX_BYTES + 1), "256 KiB"),
    ],
)
async def test_response_limits(monkeypatch, status, body, message):
    async def reply(self, request, **kwargs):
        return httpx.Response(status, stream=httpx.ByteStream(body), request=request)

    monkeypatch.setattr(httpx.AsyncClient, "send", reply)
    with pytest.raises(ValueError, match=message):
        await fetch("https://example.org/data", {"https://example.org"}, "http://127.0.0.1:8000")
