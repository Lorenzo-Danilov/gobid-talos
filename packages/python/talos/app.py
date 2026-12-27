from __future__ import annotations

import asyncio
import contextvars
import functools
import inspect
import threading
from contextlib import contextmanager
from typing import Any, Callable, Iterable, Iterator, Mapping

from .client import Answer, Talos

START, END = "__start__", "__end__"


class App:
    def __init__(self, id: str, name: str, *, kind: str = "app", automation_flow: str | None = None, description: str | None = None, url: str | None = None, framework: str | None = None, **talos: Any):
        self.id = id
        self.name = name
        self._about = {key: value for key, value in (("kind", kind), ("description", description), ("url", url), ("framework", framework)) if value}
        self._options = {**talos, "automation_flow": automation_flow}
        self._nodes: dict[str, dict[str, Any]] = {}
        self._edges: list[dict[str, Any]] = []
        self._run: contextvars.ContextVar[str | None] = contextvars.ContextVar(f"talos_run_{id}", default=None)
        self._control: Talos | None = None
        self._lock = threading.RLock()

    def __enter__(self) -> "App":
        return self

    def __exit__(self, *_: object) -> None:
        self.close()

    def close(self) -> None:
        with self._lock:
            control, self._control = self._control, None
        if control:
            control.close()

    def step(self, name: str, *, after: str | Iterable[str] = (), kind: str = "step") -> Callable[[Callable[..., Any]], Callable[..., Any]]:
        self._declare(name, kind, after)

        def decorate(function: Callable[..., Any]) -> Callable[..., Any]:
            if inspect.iscoroutinefunction(function):
                @functools.wraps(function)
                async def followed(*args: Any, **kwargs: Any) -> Any:
                    step = await asyncio.to_thread(self._begin, name)
                    try:
                        result = await function(*args, **kwargs)
                    except BaseException as error:
                        await asyncio.to_thread(self._finish, name, step, error)
                        raise
                    await asyncio.to_thread(self._finish, name, step)
                    return result
            else:
                @functools.wraps(function)
                def followed(*args: Any, **kwargs: Any) -> Any:
                    step = self._begin(name)
                    try:
                        result = function(*args, **kwargs)
                    except BaseException as error:
                        self._finish(name, step, error)
                        raise
                    self._finish(name, step)
                    return result
            return followed

        return decorate

    def talos_step(self, name: str, prompt: str | Callable[[Any], str], *, output: str | Callable[[Answer], Mapping[str, Any]] = "talos", after: str | Iterable[str] = (), **talos: Any) -> Callable[[Any], dict[str, Any]]:
        self._declare(name, "talos", after)

        def run_step(state: Any = None) -> dict[str, Any]:
            answer = self.ask(name, prompt(state) if callable(prompt) else prompt, **talos)
            return dict(output(answer)) if callable(output) else {output: answer.text}

        run_step.__name__ = name
        return run_step

    def ask(self, name: str, text: str, **talos: Any) -> Answer:
        run = self._run.get()
        if run and self._declare(name, "talos"):
            self.register()
        target = {"integration": self.id, "run": run, "node": name} if run else None
        asked = {option: talos.pop(option) for option in ("on_event", "schema", "images") if option in talos}
        with Talos(**{**self._options, **talos}) as worker:
            return worker.ask(text, step=target, **asked)

    async def ask_async(self, name: str, text: str, **talos: Any) -> Answer:
        return await asyncio.to_thread(self.ask, name, text, **talos)

    def map(self) -> dict[str, Any]:
        with self._lock:
            known = set(self._nodes)
            return {"schema": 1, "id": self.id, "name": self.name, **self._about, "nodes": list(self._nodes.values()), "edges": [edge for edge in self._edges if {edge["from"], edge["to"]} <= known]}

    def register(self) -> dict[str, Any]:
        with self._lock:
            return self._talos().register(self.map())

    @contextmanager
    def run(self) -> Iterator[str]:
        self.register()
        control = self._talos()
        run = control.start_run(self.id)
        token = self._run.set(run)
        state = "stopped"
        try:
            yield run
            state = "completed"
        except Exception:
            state = "failed"
            raise
        finally:
            self._run.reset(token)
            control.end_run(self.id, run, state)

    def invoke(self, graph: Any, input: Any, config: Mapping[str, Any] | None = None) -> Any:
        self._read_graph(graph)
        self.register()
        control = self._talos()
        run = control.start_run(self.id)
        token = self._run.set(run)
        followed = {name for name, node in self._nodes.items() if node["kind"] != "talos"}
        open_steps: dict[str, tuple[str, str]] = {}
        state, result, waiting = "stopped", None, False
        try:
            for mode, event in graph.stream(input, config, stream_mode=["tasks", "values"]):
                if mode == "values":
                    result = event
                    continue
                name, task = event["name"], event["id"]
                if "triggers" in event:
                    if name in followed:
                        open_steps[task] = (name, control.report_step(self.id, run, name, "running"))
                    continue
                paused = bool(event.get("interrupts"))
                waiting = waiting or paused
                if task in open_steps:
                    error = event.get("error")
                    control.report_step(self.id, run, name, "failed" if error else "waiting" if paused else "completed", step=open_steps[task][1], error=str(error) if error else None)
                    if not paused:
                        open_steps.pop(task)
            state = "waiting" if waiting else "completed"
            return result
        except Exception as error:
            state = "failed"
            for name, step in open_steps.values():
                control.report_step(self.id, run, name, "failed", step=step, error=str(error) or type(error).__name__)
            raise
        finally:
            self._run.reset(token)
            control.end_run(self.id, run, state)

    def _declare(self, name: str, kind: str, after: str | Iterable[str] = ()) -> bool:
        sources = [after] if isinstance(after, str) else list(after)
        with self._lock:
            added = name not in self._nodes
            if added:
                self._nodes[name] = {"id": name, "kind": kind}
            self._edges.extend({"from": source, "to": name} for source in sources)
            return added

    def _read_graph(self, graph: Any) -> None:
        drawn = graph.get_graph()
        names, kinds = {START: "Inizio", END: "Fine"}, {START: "start", END: "end"}
        with self._lock:
            talos_nodes = {name for name, node in self._nodes.items() if node["kind"] == "talos"}
            self._about = {"framework": "LangGraph", **self._about, "kind": "flow"}
            self._nodes = {key: {"id": key, "name": names.get(key, key), "kind": kinds.get(key, "talos" if key in talos_nodes else "step")} for key in drawn.nodes}
            self._edges = [{"from": edge.source, "to": edge.target, **({"label": str(edge.data)} if edge.data is not None and str(edge.data) != edge.target else {}), **({"conditional": True} if edge.conditional else {})} for edge in drawn.edges]

    def _begin(self, name: str) -> str | None:
        run = self._run.get()
        return self._talos().report_step(self.id, run, name, "running") if run else None

    def _finish(self, name: str, step: str | None, error: BaseException | None = None) -> None:
        run = self._run.get()
        if run and step:
            self._talos().report_step(self.id, run, name, "failed" if error else "completed", step=step, error=(str(error) or type(error).__name__) if error else None)

    def _talos(self) -> Talos:
        with self._lock:
            if self._control is None:
                self._control = Talos(**self._options)
            return self._control
