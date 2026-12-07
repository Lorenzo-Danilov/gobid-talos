"""Exercise clear/resume lifecycle ordering through the compiled terminal client."""
import fcntl
import json
import os
from pathlib import Path
import pty
import select
import shutil
import signal
import struct
import subprocess
import tempfile
import termios
import time

repo = Path(__file__).resolve().parent.parent
root = Path(tempfile.mkdtemp(prefix="talos-lifecycle-pty-"))
cwd, config, journal = root / "project", root / "config", root / "events.jsonl"
cwd.mkdir()
plugin = config / "plugins" / "lifecycle-probe"
(plugin / ".claude-plugin").mkdir(parents=True)
(plugin / "hooks").mkdir()
(plugin / ".claude-plugin/plugin.json").write_text('{"name":"lifecycle-probe"}')
(plugin / "hooks/hooks.json").write_text('{"modules":["./register.mjs"]}')
(plugin / "hooks/register.mjs").write_text("""
import {appendFileSync} from 'node:fs';
export function register(on) {
  for (const name of ['session.start','session.end']) on(name, async ($,e,next) => {
    appendFileSync(%s, JSON.stringify({name,...e})+'\\n');
    return next(e);
  });
}
""" % json.dumps(str(journal)))
(config / "plugins.json").write_text(json.dumps({"plugins": {"lifecycle-probe": {
    "enabled": True, "source": str(plugin), "installedAt": 0, "options": {}
}}}))
master, slave = pty.openpty()
fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 32, 120, 0, 0))
env = dict(os.environ)
env.pop("TALOS_NO_GLOBAL_CONFIG", None)
env.update(HOME=str(root), TALOS_NO_LOGIN="1", TALOS_NO_ONBOARDING="1", TALOS_CONFIG_DIR=str(config),
           TALOS_DEFAULT_TRUST="deny", TALOS_WORKSPACE_SESSIONS="0", TALOS_COMPUTER_USE="0",
           TALOS_SESSION_DIR=str(root / "sessions"),
           TALOS_MODELS_DEV="0", TALOS_AUTO_TITLE="0", TERM="xterm-256color")
process = subprocess.Popen([shutil.which("node") or "node", "dist/index.js", "--cwd", str(cwd)],
                           cwd=repo, env=env, stdin=slave, stdout=slave, stderr=slave, start_new_session=True)
os.close(slave)
transcript = ""

def wait_for(predicate, timeout=15):
    global transcript
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if predicate():
            return
        ready, _, _ = select.select([master], [], [], .1)
        if ready:
            try:
                transcript += os.read(master, 100000).decode("utf8", "replace")
            except OSError:
                break
        if process.poll() is not None:
            break
    Path("/tmp/talos-lifecycle-pty-failure.log").write_text(transcript)
    raise RuntimeError("Lifecycle assertion timed out; events=" + str(events()) + "; transcript=/tmp/talos-lifecycle-pty-failure.log")

def events():
    return [json.loads(line) for line in journal.read_text().splitlines()] if journal.exists() else []

try:
    wait_for(lambda: len(events()) == 1 and "GOBIDGROUP" in transcript)
    first = events()[0]["sessionId"]
    os.write(master, b"/rename Before clear\r")
    wait_for(lambda: (root / "sessions" / (first + ".jsonl")).exists())
    os.write(master, b"/clear\r")
    wait_for(lambda: len(events()) >= 3)
    second = events()[2]["sessionId"]
    assert second != first
    assert events()[1]["reason"] == "clear" and events()[1]["sessionId"] == first
    until = time.monotonic() + .5
    wait_for(lambda: time.monotonic() >= until)
    os.write(master, ("/resume " + first + "\r").encode())
    wait_for(lambda: len(events()) >= 5)
    assert events()[3]["reason"] == "resume" and events()[3]["sessionId"] == second
    assert events()[4]["sessionId"] == first
    print("PASS: compiled terminal /clear and /resume emit ordered end/start for the correct conversations")
finally:
    try:
        os.killpg(process.pid, signal.SIGTERM)
    except ProcessLookupError:
        pass
    try:
        process.wait(timeout=4)
    except subprocess.TimeoutExpired:
        os.killpg(process.pid, signal.SIGKILL)
        process.wait()
    os.close(master)
    shutil.rmtree(root)
