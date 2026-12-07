"""Exercise an installed portable mod against the compiled terminal client."""
import fcntl
import json
import os
from pathlib import Path
import pty
import re
import select
import shutil
import signal
import struct
import subprocess
import tempfile
import termios
import time

repo = Path(__file__).resolve().parent.parent
root = Path(tempfile.mkdtemp(prefix="talos-mod-command-pty-"))
cwd, config = root / "project", root / "config"
cwd.mkdir()
plugin = config / "plugins" / "queue-probe"
(plugin / ".claude-plugin").mkdir(parents=True)
(plugin / "hooks").mkdir()
(plugin / ".claude-plugin/plugin.json").write_text(json.dumps({"name": "queue-probe"}))
(plugin / "hooks/hooks.json").write_text('{"modules":["./register.mjs"]}')
(plugin / "hooks/register.mjs").write_text("""
import {atom,read} from 'claude-code';
import {jsx} from 'claude-code/jsx-runtime';
const fixture = atom({plugin:'queue-probe',key:'native-smoke'},0);
export function register(on) {
  on('session.start', async ($, e, next) => {
    $.clock.after(1500, async () => {
      try {
        const settings = await $.settings.read();
        if (!settings.model) throw Error('Missing model');
        if (await read($,fixture)!==0 || jsx('Text',{children:'fixture'}).type!=='Text') throw Error('Embedded mod helpers unavailable');
        const output = await $.tool.call({tool:'run_program',input:{code:"console.log('NATIVE_KERNEL_EXECUTED'); return 7;"}});
        if (!String(output).includes('NATIVE_KERNEL_EXECUTED')) throw Error('Program kernel failed: '+String(output));
        await $.ui.notify('NATIVE_KERNEL_OK');
        await $.ui.notify('PUBLIC_SETTINGS_OK');
        await $.command.run({command:'rename', args:'Queued local title'});
        await $.ui.notify('QUEUE_RESULT_OK');
      } catch (error) { await $.ui.notify('QUEUE_PROBE_ERROR:' + String(error)); }
    });
    return next(e);
  });
}
""")
(config / "plugins.json").write_text(json.dumps({"plugins": {"queue-probe": {
    "enabled": True, "source": str(plugin), "installedAt": 0, "options": {}
}}}))
master, slave = pty.openpty()
fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 32, 120, 0, 0))
env = dict(os.environ)
env.pop("TALOS_NO_GLOBAL_CONFIG", None)
env.update(HOME=str(root), TALOS_NO_LOGIN="1", TALOS_NO_ONBOARDING="1", TALOS_CONFIG_DIR=str(config),
           TALOS_DEFAULT_TRUST="deny", TALOS_WORKSPACE_SESSIONS="0", TALOS_COMPUTER_USE="0",
           TALOS_MODELS_DEV="0", TALOS_AUTO_TITLE="0", TERM="xterm-256color")
process = None
transcript = ""


def expect(text, timeout=20):
    global transcript
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if text in transcript:
            return
        readable, _, _ = select.select([master], [], [], 0.1)
        if readable:
            try:
                transcript += os.read(master, 100000).decode("utf8", "replace")
            except OSError:
                break
        if "QUEUE_PROBE_ERROR:" in transcript:
            raise RuntimeError("Portable mod failed")
        if process.poll() is not None:
            break
    screen = re.sub(r"\x1b\[[0-9;?]*[A-Za-z]", "", transcript[-4000:])
    raise RuntimeError("Expected terminal output: " + text + "; last screen: " + screen)


try:
    command = [env["TALOS_PTY_BINARY"]] if env.get("TALOS_PTY_BINARY") else [shutil.which("node"), "dist/index.js"]
    process = subprocess.Popen(command + ["--cwd", str(cwd)], cwd=repo,
                               env=env, stdin=slave, stdout=slave, stderr=slave, start_new_session=True)
    os.close(slave)
    slave = None
    expect("Consenti: run_program")
    os.write(master, b"\r")
    expect("NATIVE_KERNEL_OK")
    expect("PUBLIC_SETTINGS_OK")
    expect("Consenti: command_run")
    os.write(master, b"\r")
    expect("QUEUE_RESULT_OK")
    assert "Queued local title" in transcript
    print("PASS: TUI, installed mod, state/JSX helpers, real program kernel, settings, queued rename, consent and callback")
finally:
    if process is not None:
        try:
            os.killpg(process.pid, signal.SIGTERM)
        except ProcessLookupError:
            pass
        try:
            process.wait(timeout=4)
        except subprocess.TimeoutExpired:
            os.killpg(process.pid, signal.SIGKILL)
            process.wait()
    if slave is not None:
        os.close(slave)
    os.close(master)
    shutil.rmtree(root)
