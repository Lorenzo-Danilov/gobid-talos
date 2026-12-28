from __future__ import annotations

import json
import os
import queue
import re
import secrets
import shutil
import subprocess
import tempfile
import threading
import unicodedata
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Mapping, Sequence

from .client import Talos, TalosError
from .enterprise import Enterprise

SECRETS = ("TALOS_BACKEND_ADMIN_TOKEN", "TALOS_BACKEND_MANAGE_TOKEN", "TALOS_DASHBOARD_SOURCES")
PLACES = ("TALOS_CONFIG_DIR", "TALOS_HOME", "TALOS_SESSION_DIR", "TALOS_MEMORY_DIR", "TALOS_COWORK_DIR")
FIELDS = {"name", "url", "token", "tokenEnv", "home"}


def _identifier(name: str) -> str:
    plain = "".join(letter for letter in unicodedata.normalize("NFKD", name) if not unicodedata.combining(letter))
    return re.sub(r"[^a-z0-9]+", "-", plain.lower()).strip("-")


def _checked(value: Any, secret: bool = True) -> list[dict[str, str]]:
    if not isinstance(value, (list, tuple)) or not value:
        raise TalosError("Le fonti sono un elenco con almeno un Talos", "SOURCES")
    seen: set[str] = set()
    for source in value:
        name = source.get("name") if isinstance(source, Mapping) else None
        if not isinstance(name, str) or not _identifier(name):
            raise TalosError("Ogni fonte ha bisogno di un nome", "SOURCES")
        local = "url" not in source
        problems = (
            (set(source) - FIELDS, f"campo sconosciuto {', '.join(sorted(map(str, set(source) - FIELDS)))}"),
            (_identifier(name) in seen, "un'altra fonte ha gia' questo nome"),
            (any(not isinstance(field, str) or not field for field in source.values()), "i campi sono testi non vuoti"),
            ("token" in source and not secret, "non scrivere il token nel file: indica in tokenEnv la variabile che lo contiene"),
            (not local and "home" in source, "usa url per un Talos gia' avviato oppure home per uno di questo computer"),
            (local and ("token" in source or "tokenEnv" in source), "il token serve solo insieme a url"),
            (not local and "token" not in source and "tokenEnv" not in source, "manca token o tokenEnv"),
        )
        for wrong, reason in problems:
            if wrong:
                raise TalosError(f'Fonte "{name}": {reason}', "SOURCES")
        seen.add(_identifier(name))
    return [dict(source) for source in value]


def _read(environment: Mapping[str, str], file: str | os.PathLike[str] | None) -> list[dict[str, str]]:
    home = environment.get("USERPROFILE" if os.name == "nt" else "HOME") or Path.home()
    folder = environment.get("TALOS_CONFIG_DIR") or Path(home) / ".talos"
    path = Path(file).expanduser() if file else Path(folder) / "sources.json"
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError as error:
        if file is None:
            return [{"name": "Questo computer"}]
        raise TalosError(f"Non riesco a leggere {path}", "SOURCES") from error
    except OSError as error:
        raise TalosError(f"Non riesco a leggere {path}", "SOURCES") from error
    except ValueError as error:
        raise TalosError(f"{path} non e' un JSON valido", "SOURCES") from error
    return _checked(value, secret=False)


class _Child:
    def __init__(self, arguments: Sequence[str], environment: Mapping[str, str], timeout: float):
        self._errors = tempfile.TemporaryFile()
        try:
            self._process = subprocess.Popen(arguments, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=self._errors, env=dict(environment), encoding="utf-8")
        except OSError as error:
            self._errors.close()
            raise TalosError(f"Talos non parte: {error}", "START") from error
        first: queue.Queue[str] = queue.Queue()
        self._reader = threading.Thread(target=self._read, args=(first,), daemon=True)
        self._reader.start()
        try:
            self.url = self._address(first, timeout)
        except BaseException:
            self.close()
            raise

    @property
    def alive(self) -> bool:
        return self._process.poll() is None

    def _read(self, first: "queue.Queue[str]") -> None:
        assert self._process.stdout
        for line in self._process.stdout:
            first.put(line)
        first.put("")

    def _address(self, first: "queue.Queue[str]", timeout: float) -> str:
        try:
            line = first.get(timeout=timeout)
        except queue.Empty:
            raise TalosError("Talos non e' partito in tempo", "TIMEOUT") from None
        if not line:
            self._process.wait()
            self._errors.seek(0)
            reason = self._errors.read()[-2000:].decode("utf-8", "replace").strip()
            raise TalosError(f"Talos non parte: {reason or self._process.returncode}", "START")
        try:
            return json.loads(line)["url"]
        except (ValueError, KeyError, TypeError):
            raise TalosError(f"Risposta inattesa da Talos: {line.strip()}", "PROTOCOL") from None

    def close(self) -> None:
        try:
            if self._process.stdin:
                self._process.stdin.close()
        except OSError:
            pass
        try:
            self._process.wait(timeout=10)
        except subprocess.TimeoutExpired:
            self._process.kill()
            self._process.wait()
        self._reader.join(timeout=5)
        if self._process.stdout:
            self._process.stdout.close()
        self._errors.close()


@dataclass(frozen=True)
class Outcome:
    ok: bool
    value: Any = None
    error: str | None = None
    code: str | None = None


class Dashboard:
    def __init__(self, child: _Child):
        self._child = child
        self.url = child.url

    def close(self) -> None:
        self._child.close()

    def __enter__(self) -> "Dashboard":
        return self

    def __exit__(self, *_: Any) -> None:
        self.close()


class Sources:
    def __init__(
        self,
        sources: Sequence[Mapping[str, str]] | str | os.PathLike[str] | None = None,
        *,
        command: Sequence[str] = ("talos",),
        env: Mapping[str, str] | None = None,
        start_timeout: float = 60,
    ):
        self._env = {**os.environ, **(env or {})}
        from_file = sources is None or isinstance(sources, (str, os.PathLike))
        self._list = _read(self._env, sources) if from_file else _checked(sources)
        self._command = tuple(command)
        self._timeout = start_timeout
        self._children: dict[str, tuple[_Child, str]] = {}
        self._dashboards: list[_Child] = []
        self._locks = {source["name"]: threading.Lock() for source in self._list}
        self._checking = threading.Lock()
        self._supported = False
        self._closed = False

    @property
    def names(self) -> list[str]:
        return [source["name"] for source in self._list]

    def __enter__(self) -> "Sources":
        return self

    def __exit__(self, *_: Any) -> None:
        self.close()

    def get(self, name: str | None = None) -> Enterprise:
        source = self._find(name)
        if "url" in source:
            return Enterprise(source["url"], self._token(source))
        with self._locks[source["name"]]:
            child, token = self._children.get(source["name"], (None, ""))
            if child is None or not child.alive:
                if child:
                    child.close()
                token = secrets.token_hex(32)
                child = self._launch(["enterprise", "serve", "--with-parent"], {**self._place(source), "TALOS_BACKEND_MANAGE_TOKEN": token, "TALOS_BACKEND_HOST": "127.0.0.1", "TALOS_BACKEND_PORT": "0"})
                self._children[source["name"]] = (child, token)
            return Enterprise(child.url, token)

    def talos(self, name: str | None = None, **options: Any) -> Talos:
        source = self._find(name)
        if "url" in source:
            raise TalosError(f'Fonte "{source["name"]}": su un Talos remoto si usa get, non talos', "SOURCES")
        options = {"command": self._command, **options}
        return Talos(**{**options, "env": {**self._env, **self._place(source), **(options.get("env") or {})}})

    def call_all(self, operation: str, **fields: Any) -> dict[str, Outcome]:
        def one(name: str) -> Outcome:
            try:
                return Outcome(True, self.get(name).call(operation, **fields))
            except TalosError as error:
                return Outcome(False, error=str(error), code=error.code)

        with ThreadPoolExecutor(max_workers=min(8, len(self._list))) as pool:
            return dict(zip(self.names, pool.map(one, self.names)))

    def dashboard(self, *, port: int | None = None, open: bool = True, read_only: bool = False) -> Dashboard:
        listed = [{"name": source["name"], "url": source["url"], "token": self._token(source)} if "url" in source else source for source in self._list]
        arguments = ["dashboard", "--with-parent", *([] if open else ["--no-open"]), *(["--read-only"] if read_only else []), *(["--port", str(port)] if port else [])]
        child = self._launch(arguments, {"TALOS_DASHBOARD_SOURCES": json.dumps(listed)})
        self._dashboards.append(child)
        return Dashboard(child)

    def close(self) -> None:
        self._closed = True
        children = [child for child, _ in self._children.values()] + self._dashboards
        self._children = {}
        self._dashboards = []
        for child in children:
            child.close()

    def _find(self, name: str | None) -> dict[str, str]:
        if name is None:
            return self._list[0]
        for source in self._list:
            if source["name"] == name:
                return source
        raise TalosError(f"Fonte sconosciuta: {name}", "SOURCES")

    def _token(self, source: Mapping[str, str]) -> str:
        token = source.get("token") or self._env.get(source.get("tokenEnv", ""))
        if not token:
            raise TalosError(f'Fonte "{source["name"]}": la variabile {source.get("tokenEnv")} e\' vuota', "TOKEN")
        return token

    def _place(self, source: Mapping[str, str]) -> dict[str, str | None]:
        if "home" not in source:
            return {}
        home = str(Path(source["home"]).expanduser().resolve())
        return {"HOME": home, "USERPROFILE": home, **{name: None for name in PLACES}}

    def _arguments(self, environment: Mapping[str, str]) -> list[str]:
        return [shutil.which(self._command[0], path=environment.get("PATH")) or self._command[0], *self._command[1:]]

    def _launch(self, arguments: Sequence[str], extra: Mapping[str, str | None]) -> _Child:
        if self._closed:
            raise TalosError("Le fonti sono state chiuse", "CLOSED")
        clean = {name: value for name, value in self._env.items() if name not in SECRETS}
        with self._checking:
            if not self._supported:
                self._check(clean)
                self._supported = True
        environment = {name: value for name, value in {**clean, **extra}.items() if value is not None}
        return _Child([*self._arguments(clean), *arguments], environment, self._timeout)

    def _check(self, environment: Mapping[str, str]) -> None:
        try:
            answer = subprocess.run([*self._arguments(environment), "enterprise", "--help"], stdin=subprocess.DEVNULL, capture_output=True, env=dict(environment), timeout=self._timeout)
        except (OSError, subprocess.TimeoutExpired) as error:
            raise TalosError(f"Talos non parte: {error}", "START") from error
        if b"--with-parent" not in answer.stdout:
            raise TalosError("Questa versione di Talos e' troppo vecchia: aggiorna con talos update", "PROTOCOL")
