from __future__ import annotations

import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Iterator

from .client import TalosError

LOCAL = ("127.0.0.1", "localhost", "::1")
SILENCE = 60


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_: Any) -> None:
        return None


class Enterprise:
    def __init__(self, url: str = "http://127.0.0.1:8787", token: str | None = None, *, timeout: float = 120):
        address = urllib.parse.urlsplit(url)
        local = address.scheme == "http" and address.hostname in LOCAL
        if address.scheme != "https" and not local:
            raise TalosError("Fuori da questo computer serve un indirizzo https", "INSECURE")
        token = token or os.environ.get("TALOS_BACKEND_MANAGE_TOKEN")
        if not token:
            raise TalosError("Manca il token: passa token o imposta TALOS_BACKEND_MANAGE_TOKEN", "TOKEN")
        self._base = url.rstrip("/") + "/api/admin"
        self._headers = {"authorization": f"Bearer {token}", "content-type": "application/json"}
        self._timeout = timeout
        self._opener = urllib.request.build_opener(_NoRedirect, *([urllib.request.ProxyHandler({})] if local else []))

    def operations(self) -> list[dict[str, Any]]:
        return self._send("/operations")["operations"]

    def call(self, operation: str, **fields: Any) -> Any:
        return self._send("/operations", {**fields, "operation": operation})["result"]

    def graph(self, project: str, chat: str | None = None) -> dict[str, list[dict[str, Any]]]:
        nodes: list[dict[str, Any]] = []
        edges: list[dict[str, Any]] = []
        groups: dict[int, dict[str, Any]] = {}
        offset: int | None = 0
        while offset is not None:
            page = self.call("memory.graph", project=project, offset=offset, limit=1000, **({"chat": chat} if chat else {}))
            nodes.extend(page["nodes"])
            edges.extend(page["edges"])
            groups.update({group["id"]: group for group in page["groups"]})
            offset = page.get("next")
        return {"nodes": nodes, "edges": edges, "groups": list(groups.values())}

    def follow(self, project: str, chat: str, *, after: str | None = None) -> Iterator[dict[str, Any]]:
        last = after
        while True:
            try:
                for event in self._stream(project, chat, last):
                    last = event["id"]
                    yield event
            except OSError:
                pass
            time.sleep(1)

    def _stream(self, project: str, chat: str, after: str | None) -> Iterator[dict[str, Any]]:
        query = urllib.parse.urlencode({"project": project, "chat": chat, **({"after": after} if after else {})})
        with self._open(f"/memory/stream?{query}", None, SILENCE) as response:
            kind = ""
            for line in response:
                text = line.decode("utf-8").rstrip("\n")
                if text.startswith("event: "):
                    kind = text[7:]
                elif text.startswith("data: "):
                    data = json.loads(text[6:])
                    if kind == "problem":
                        raise TalosError(data["error"], "STREAM")
                    yield data
                elif not text:
                    kind = ""

    def _send(self, path: str, body: dict[str, Any] | None = None) -> dict[str, Any]:
        try:
            with self._open(path, body, self._timeout) as response:
                return json.load(response)
        except OSError as error:
            raise TalosError(f"Talos Enterprise non risponde: avvia talos enterprise serve ({error})", "OFFLINE") from error

    def _open(self, path: str, body: dict[str, Any] | None, timeout: float) -> Any:
        data = None if body is None else json.dumps(body).encode()
        try:
            return self._opener.open(urllib.request.Request(self._base + path, data=data, headers=self._headers), timeout=timeout)
        except urllib.error.HTTPError as error:
            with error:
                try:
                    problem = json.load(error)
                except ValueError:
                    problem = {}
            raise TalosError(problem.get("error", f"errore {error.code}"), problem.get("code")) from None
