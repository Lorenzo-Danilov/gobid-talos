from __future__ import annotations

import json
import sys
from contextlib import redirect_stdout
from typing import Any, Callable, Mapping

PROTOCOLS = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")


def serve_graph(graph: Any, name: str, description: str, input_schema: Mapping[str, Any], *, result: Callable[[Any], Any] | None = None, config: Mapping[str, Any] | None = None) -> None:
    def run(**arguments: Any) -> Any:
        state = graph.invoke(arguments, config)
        return result(state) if result else state

    serve(run, name, description, input_schema)


def serve(function: Callable[..., Any], name: str, description: str, input_schema: Mapping[str, Any]) -> None:
    output = sys.stdout
    tool = {"name": name, "description": description, "inputSchema": dict(input_schema)}

    def call(arguments: Mapping[str, Any]) -> dict[str, Any]:
        try:
            with redirect_stdout(sys.stderr):
                value = function(**arguments)
            text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, default=str)
            return {"content": [{"type": "text", "text": text}]}
        except Exception as error:
            return {"content": [{"type": "text", "text": f"{name} non e' riuscito: {error}"}], "isError": True}

    def answer(method: str, params: Mapping[str, Any]) -> dict[str, Any] | None:
        if method == "initialize":
            wanted = params.get("protocolVersion")
            return {"protocolVersion": wanted if wanted in PROTOCOLS else PROTOCOLS[0], "capabilities": {"tools": {}}, "serverInfo": {"name": name, "version": "1"}}
        if method == "ping":
            return {}
        if method == "tools/list":
            return {"tools": [tool]}
        if method == "tools/call" and params.get("name") == name:
            return call(params.get("arguments") or {})
        return None

    for line in sys.stdin:
        try:
            message = json.loads(line)
        except ValueError:
            continue
        if not isinstance(message, dict) or "id" not in message or "method" not in message:
            continue
        reply = answer(message["method"], message.get("params") or {})
        outcome = {"error": {"code": -32601, "message": "metodo o strumento sconosciuto"}} if reply is None else {"result": reply}
        output.write(json.dumps({"jsonrpc": "2.0", "id": message["id"], **outcome}, ensure_ascii=False) + "\n")
        output.flush()
