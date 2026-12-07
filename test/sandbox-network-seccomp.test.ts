import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, openSync, closeSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { sandboxProcess } from "../src/core/sandbox.js";
import { sandboxNetworkSeccomp } from "../src/core/sandbox-network-seccomp.js";

test("Linux network filter forbids host Unix sockets and io_uring while permitting isolated IP sockets", t => {
  if (process.platform !== "linux" || !["x64", "arm64"].includes(process.arch) || !existsSync("/usr/bin/bwrap") || !existsSync("/usr/bin/python3")) { t.skip("Requires native Linux bubblewrap and Python fixture"); return; }
  const cwd = mkdtempSync(join(tmpdir(), "network-seccomp-")), filter = join(cwd, "network.bpf");
  writeFileSync(filter, sandboxNetworkSeccomp());
  const python = `import socket,ctypes,errno\nsocket.socket(socket.AF_INET,socket.SOCK_STREAM).close()\nsocket.socket(socket.AF_INET6,socket.SOCK_STREAM).close()\ntry:\n socket.socket(socket.AF_UNIX,socket.SOCK_STREAM)\n raise Exception('Unix socket allowed')\nexcept OSError as e:\n assert e.errno==errno.EPERM,e\ntry:\n socket.socketpair()\n raise Exception('socketpair allowed')\nexcept OSError as e:\n assert e.errno==errno.EPERM,e\nlibc=ctypes.CDLL(None,use_errno=True)\nassert libc.syscall(425,0,0)==-1\nassert ctypes.get_errno()==errno.EPERM\nprint('network filter enforced')`;
  const wrapper = sandboxProcess("/usr/bin/python3", ["-c", python], { cwd, env: { ...process.env, TALOS_NO_GLOBAL_CONFIG: "1" }, fsRoots: [] }, { force: true });
  const fd = openSync(filter, "r");
  try {
    const result = spawnSync(wrapper.command, ["--seccomp", "3", ...wrapper.args], { cwd, env: wrapper.env, stdio: ["ignore", "pipe", "pipe", fd], encoding: "utf8", timeout: 10000 });
    assert.equal(result.status, 0, result.stderr + String(result.error ?? "")); assert.match(result.stdout, /network filter enforced/);
  } finally { closeSync(fd); wrapper.cleanup(); }
});
test("unsupported syscall architectures are rejected before a process is started", () => {
  assert.throws(() => sandboxNetworkSeccomp("unknown" as NodeJS.Architecture), /architettura/);
});
