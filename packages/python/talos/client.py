from __future__ import annotations

import asyncio
import base64
import itertools
import json
import os
import queue
import shutil
import subprocess
import tempfile
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Mapping, Sequence

PROTOCOL = "gobidgroup.talos-rpc"
CLOSED = object()
IMAGE_TYPES = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp"}
MAX_IMAGES = 10


class TalosError(RuntimeError):
    def __init__(self, message: str, code: str | None = None):
        super().__init__(message)
        self.code = code


@dataclass(frozen=True)
class ProgramTool:
    run: Callable[..., Any]
    name: str
    description: str
    input_schema: Mapping[str, Any]


@dataclass(frozen=True)
class Answer:
    text: str
    usage: Mapping[str, Any] = field(default_factory=dict)
    value: Any = None


def _image(image: str | os.PathLike[str] | Mapping[str, str]) -> dict[str, str]:
    if isinstance(image, Mapping):
        if image.get("mime") not in IMAGE_TYPES.values():
            raise TalosError(f"tipo di immagine non supportato: {image.get('mime')}")
        return dict(image)
    path = Path(image)
    mime = IMAGE_TYPES.get(path.suffix.lower())
    if not mime:
        raise TalosError(f"tipo di immagine non supportato: {path}")
    return {"data": base64.b64encode(path.read_bytes()).decode("ascii"), "mime": mime, "filename": path.name}


class Talos:
    def __init__(
        self,
        cwd: str | os.PathLike[str] | None = None,
        *,
        automation_flow: str | None = None,
        model: str | None = None,
        command: Sequence[str] = ("talos",),
        env: Mapping[str, str | None] | None = None,
        effort: str | None = None,
        tools: Sequence[str] | None = None,
        exclude_tools: Sequence[str] = (),
        add_dirs: Sequence[str | os.PathLike[str]] = (),
        agent: str | None = None,
        fallback_model: str | None = None,
        on_event: Callable[[dict[str, Any]], None] | None = None,
        on_permission: Callable[[str, str], bool | tuple[bool, str]] | None = None,
        on_tool: Callable[[str, dict[str, Any]], str | dict[str, Any] | None] | None = None,
        program_tools: Sequence[ProgramTool] = (),
        agents: bool = False,
        on_question: Callable[[str, list[str]], str | None] | None = None,
        resume: str | None = None,
        continue_last: bool = False,
        fork: bool = False,
        max_cost_usd: float | None = None,
        max_turns: int | None = None,
        instructions: str | None = None,
        skills: Sequence[str | os.PathLike[str]] = (),
        plugins: Sequence[str | os.PathLike[str]] = (),
        timeout: float = 900,
        start_timeout: float = 60,
    ):
        if resume is not None and continue_last:
            raise TalosError("scegli tra resume e continue_last")
        if fork and resume is None and not continue_last:
            raise TalosError("fork copia una chat: aggiungi resume o continue_last")
        environment = {name: value for name, value in {**os.environ, **(env or {})}.items() if value is not None}
        if automation_flow:
            environment["TALOS_AUTOMATION_FLOW"] = automation_flow
        if agents:
            environment |= {"TALOS_RPC_AGENTS": "1", "TALOS_BACKGROUND_AGENTS": "0"}
        for name in ("TALOS_BACKEND_ADMIN_TOKEN", "TALOS_BACKEND_MANAGE_TOKEN", "TALOS_DASHBOARD_SOURCES"):
            environment.pop(name, None)
        program = shutil.which(command[0], path=environment.get("PATH")) or command[0]
        arguments = [program, *command[1:], "--rpc", *(["--cwd", os.fspath(cwd)] if cwd else []), *(["--model", model] if model else [])]
        arguments += ["--effort", effort] if effort else []
        arguments += ["--tools", ",".join(tools)] if tools is not None else []
        arguments += ["--exclude-tools", ",".join(exclude_tools)] if exclude_tools else []
        for folder in add_dirs:
            arguments += ["--add-dir", os.fspath(folder)]
        arguments += ["--agent", agent] if agent else []
        arguments += ["--fallback-model", fallback_model] if fallback_model else []
        arguments += ["--session-id", resume] if resume is not None else []
        arguments += ["--continue"] if continue_last else []
        arguments += ["--fork"] if fork else []
        arguments += ["--max-cost", str(max_cost_usd)] if max_cost_usd is not None else []
        arguments += ["--max-turns", str(max_turns)] if max_turns is not None else []
        arguments += ["--append-system-prompt", instructions] if instructions else []
        for path in skills:
            arguments += ["--skill", os.fspath(path)]
        for path in plugins:
            arguments += ["--plugin-dir", os.fspath(path)]
        self._timeout = timeout
        self._on_event = on_event
        self._on_permission = on_permission
        self._on_tool = on_tool
        self._program_tools = {tool.name: tool for tool in program_tools}
        self._on_question = on_question
        self._ids = itertools.count(1)
        self._waiting: dict[str, queue.Queue[Any]] = {}
        self._lock = threading.Lock()
        self._writing = threading.Lock()
        self._closed = False
        self._broken: str | None = None
        self._errors = tempfile.TemporaryFile()
        try:
            self._process = subprocess.Popen(arguments, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=self._errors, env=environment, encoding="utf-8")
        except OSError as error:
            self._errors.close()
            raise TalosError(f"Talos non parte: {error}", "START") from error
        self._reader = threading.Thread(target=self._read, daemon=True)
        self._reader.start()
        try:
            self._prepare(start_timeout)
        except BaseException:
            self.close()
            raise

    def __enter__(self) -> "Talos":
        return self

    def __exit__(self, *_: object) -> None:
        self.close()

    def ask(
        self,
        text: str,
        *,
        step: Mapping[str, str] | None = None,
        on_event: Callable[[dict[str, Any]], None] | None = None,
        schema: Mapping[str, Any] | None = None,
        images: Sequence[str | os.PathLike[str] | Mapping[str, str]] = (),
    ) -> Answer:
        if len(images) > MAX_IMAGES:
            raise TalosError(f"al massimo {MAX_IMAGES} immagini per richiesta")
        extra: dict[str, Any] = {"step": dict(step)} if step else {}
        if schema is not None:
            extra["schema"] = dict(schema)
        if images:
            extra["images"] = [_image(image) for image in images]
        parts: list[str] = []
        usage: dict[str, Any] = {}
        structured: list[Any] = []

        def observe(event: dict[str, Any]) -> None:
            kind = event.get("type")
            if kind == "text":
                parts.append(event.get("delta", ""))
            elif kind in ("tool_result", "structured_retry"):
                parts.clear()
            elif kind == "structured_output":
                structured.append(event.get("value"))
            elif kind == "usage_report":
                usage.update(event.get("session") or {})
            if on_event:
                on_event(event)

        self.request("prompt", on_event=observe, text=text, literal=True, **extra)
        if schema is not None and not structured:
            raise TalosError("Questa versione di Talos non sa rispondere con uno schema: aggiorna con talos update", "PROTOCOL")
        return Answer("".join(parts).strip(), usage, structured[-1] if structured else None)

    def send(self, text: str) -> None:
        self.request("send", text=text)

    def interrupt(self) -> None:
        self.request("abort")

    def chat_id(self) -> str:
        return self._result("history", "history")["sessionId"]

    def chats(self, archived: bool = False) -> list[dict[str, Any]]:
        return self._result("sessions", "sessions", archived=archived)["sessions"]

    def archive(self, chat: str | None = None, archived: bool = True) -> None:
        self._result("archive", "archived", archived=archived, **({"sessionId": chat} if chat is not None else {}))

    def rewind_points(self) -> list[dict[str, Any]]:
        return self._result("rewind", "rewind_points")["points"]

    def history(self) -> dict[str, Any]:
        return self._result("history", "history")

    def rename(self, name: str) -> None:
        self._result("rename", "renamed", name=name)

    def commands(self) -> list[dict[str, Any]]:
        return self._result("commands", "commands")["commands"]

    def model(self, model: str | None = None, effort: str | None = None) -> dict[str, Any]:
        change = {key: value for key, value in (("model", model), ("effort", effort)) if value is not None}
        return self._result("model", "model_state", **change)["state"]

    def rewind(self, point: str, restore: str = "both") -> list[str]:
        return self._result("rewind", "rewound", point=point, restore=restore)["files"]

    async def ask_async(self, text: str, **options: Any) -> Answer:
        return await asyncio.to_thread(self.ask, text, **options)

    def register(self, integration: Mapping[str, Any]) -> dict[str, Any]:
        return self._integration("integration", action="register", map=dict(integration))

    def start_run(self, integration: str) -> str:
        return self._integration("run", action="run_start", integration=integration)["id"]

    def end_run(self, integration: str, run: str, state: str) -> None:
        self._integration("run", action="run_end", integration=integration, run=run, state=state)

    def report_step(self, integration: str, run: str, node: str, state: str, *, step: str | None = None, error: str | None = None) -> str:
        extra = {key: value for key, value in (("step", step), ("error", error)) if value is not None}
        return self._integration("step", action="step", integration=integration, run=run, node=node, state=state, **extra)["id"]

    def request(self, kind: str, *, on_event: Callable[[dict[str, Any]], None] | None = None, timeout: float | None = None, **fields: Any) -> list[dict[str, Any]]:
        request_id = f"py-{next(self._ids)}"
        events: queue.Queue[Any] = queue.Queue()
        with self._lock:
            if self._closed:
                raise self._closed_error()
            self._waiting[request_id] = events
        limit = time.monotonic() + (timeout or self._timeout)
        received: list[dict[str, Any]] = []
        try:
            self._send({"id": request_id, "type": kind, **fields})
            while True:
                try:
                    event = events.get(timeout=max(0.0, limit - time.monotonic()))
                except queue.Empty:
                    self._send({"id": f"{request_id}-abort", "type": "abort", "target": request_id})
                    raise TalosError("Talos non ha finito in tempo", "TIMEOUT") from None
                if event is CLOSED:
                    raise self._closed_error()
                name = event.get("type")
                answer = self._answers().get(name)
                if answer:
                    answer(event)
                    continue
                if on_event:
                    on_event(event)
                else:
                    received.append(event)
                if name == "error":
                    raise TalosError(event.get("message", "errore di Talos"), event.get("code"))
                if name == "done" or kind == "abort" and name == "aborted":
                    return received
        except TalosError:
            raise
        except BaseException:
            self._send({"id": f"{request_id}-abort", "type": "abort", "target": request_id})
            raise
        finally:
            with self._lock:
                self._waiting.pop(request_id, None)

    def close(self) -> None:
        process = self._process
        try:
            if process.stdin and not process.stdin.closed:
                process.stdin.close()
        except OSError:
            pass
        try:
            process.wait(timeout=10)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()
        self._reader.join(timeout=5)
        if process.stdout:
            process.stdout.close()
        if not self._errors.closed:
            self._errors.close()

    def _prepare(self, timeout: float) -> None:
        answer = self.request("capabilities", timeout=timeout)
        protocol = next((event["protocol"] for event in answer if event.get("type") == "capabilities"), {})
        known = protocol.get("requests", [])
        if protocol.get("name") != PROTOCOL or not {"prompt", "integration", "tool_guard"} <= set(known):
            raise TalosError("Questa versione di Talos non parla con il pacchetto Python: aggiorna con talos update", "PROTOCOL")
        if self._on_permission:
            self.request("configure", permissions="interactive")
        if self._on_tool:
            self.request("tool_guard", enabled=True)
        if self._program_tools:
            self.request("program_tools", tools=[{"name": tool.name, "description": tool.description, "inputSchema": dict(tool.input_schema)} for tool in self._program_tools.values()])

    def _integration(self, result: str, **fields: Any) -> dict[str, Any]:
        return self._result("integration", "integration", **fields)[result]

    def _result(self, kind: str, answer: str, **fields: Any) -> dict[str, Any]:
        for event in self.request(kind, **fields):
            if event.get("type") == answer:
                return event
        raise TalosError("Risposta di Talos incompleta", "PROTOCOL")

    def _answers(self) -> dict[str, Callable[[dict[str, Any]], None]]:
        return {"permission_request": self._decide_permission, "tool_guard_request": self._decide_tool, "program_tool_request": self._run_program_tool, "ui_request": self._answer_question}

    def _run_program_tool(self, event: Mapping[str, Any]) -> None:
        name, failed = event.get("name", ""), False
        try:
            value = self._program_tools[name].run(**event.get("input", {}))
            output = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, default=str)
        except Exception as error:
            output, failed = f"{name} non e' riuscito: {error}", True
        self._send({"id": f"program-{next(self._ids)}", "type": "program_tool_answer", "requestId": event["requestId"], "output": output, "isError": failed})

    def _decide_permission(self, event: Mapping[str, Any]) -> None:
        allowed, note = False, ""
        try:
            answer = self._on_permission(event.get("action", ""), event.get("detail", "")) if self._on_permission else False
            allowed = answer[0] is True if isinstance(answer, tuple) else answer is True
            note = str(answer[1]) if isinstance(answer, tuple) and not allowed else ""
        finally:
            self._send({"id": f"permission-{next(self._ids)}", "type": "permission", "requestId": event["requestId"], "allow": allowed, **({"note": note} if note else {})})

    def _answer_question(self, event: Mapping[str, Any]) -> None:
        value: str | int | None = None
        try:
            if self._on_question and event.get("kind") in ("select", "input"):
                options = list(event.get("items") or []) if event["kind"] == "select" else []
                answer = self._on_question(event.get("title", ""), options)
                if answer is not None and options and answer not in options:
                    raise ValueError(f"risposta fuori dalle scelte: {answer}")
                value = options.index(answer) if answer is not None and options else answer
        finally:
            self._send({"id": f"ui-{next(self._ids)}", "type": "ui_response", "requestId": event["requestId"], "value": value})

    def _decide_tool(self, event: Mapping[str, Any]) -> None:
        answer: str | dict[str, Any] | None = "Il controllo del flusso non e' riuscito"
        try:
            answer = self._on_tool(event.get("toolName", ""), event.get("input", {})) if self._on_tool else answer
        finally:
            decision = {"allow": True} if answer is None else {"allow": True, "input": answer} if isinstance(answer, dict) else {"allow": False, "reason": str(answer)}
            self._send({"id": f"guard-{next(self._ids)}", "type": "tool_guard_answer", "requestId": event["requestId"], **decision})

    def _send(self, message: Mapping[str, Any]) -> None:
        line = json.dumps(message, ensure_ascii=False) + "\n"
        try:
            with self._writing:
                assert self._process.stdin
                self._process.stdin.write(line)
                self._process.stdin.flush()
        except (OSError, ValueError) as error:
            raise self._closed_error() from error

    def _read(self) -> None:
        assert self._process.stdout
        try:
            for line in self._process.stdout:
                try:
                    message = json.loads(line)
                    event = message["event"]
                except (ValueError, KeyError, TypeError):
                    if not line.lstrip().startswith("{"):
                        continue
                    self._broken = "Talos ha mandato una risposta illeggibile"
                    self._process.kill()
                    break
                with self._lock:
                    waiting = self._waiting.get(message.get("id") or "")
                if waiting:
                    waiting.put(event)
                else:
                    threading.Thread(target=self._outside, args=(event, message.get("id") is None), daemon=True).start()
        except ValueError:
            pass
        finally:
            with self._lock:
                self._closed = True
                waiting_all = list(self._waiting.values())
            for waiting in waiting_all:
                waiting.put(CLOSED)

    def _outside(self, event: dict[str, Any], unowned: bool) -> None:
        answer = self._answers().get(event.get("type", "")) or (self._on_event if unowned else None)
        if answer:
            try:
                answer(event)
            except Exception:
                pass

    def _closed_error(self) -> TalosError:
        if self._broken:
            return TalosError(self._broken, "PROTOCOL")
        return TalosError(self._failure(), "CLOSED")

    def _failure(self) -> str:
        try:
            self._process.wait(timeout=2)
            size = self._errors.seek(0, os.SEEK_END)
            self._errors.seek(max(0, size - 2000))
            detail = self._errors.read().decode("utf-8", "replace").strip()
        except (OSError, ValueError, subprocess.TimeoutExpired):
            detail = ""
        return f"Talos si e' chiuso: {detail}" if detail else "Talos si e' chiuso"


def ask(text: str, **options: Any) -> Answer:
    asked = {name: options.pop(name) for name in ("step", "on_event", "schema", "images") if name in options}
    with Talos(**options) as talos:
        return talos.ask(text, **asked)
