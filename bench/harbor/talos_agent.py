import glob
import os
import shlex
from pathlib import Path
from typing import override

from harbor.agents.installed.base import BaseInstalledAgent, with_prompt_template
from harbor.environments.base import BaseEnvironment
from harbor.models.agent.context import AgentContext

REPO = Path(__file__).resolve().parents[2]
REMOTE_BINARY = "/tmp/talos-harbor/talos"
LOG = "/logs/agent/talos.txt"
FORWARDED = ("CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY", "TALOS_EFFORT")


def local_binary() -> Path:
    configured = os.environ.get("TALOS_HARBOR_BINARY", "").strip()
    if configured:
        return Path(configured)
    candidates = sorted(glob.glob(str(REPO / "output" / "native" / "v*" / "linux-x64" / "talos")))
    if not candidates:
        raise FileNotFoundError("Native Talos binary not found: run npm run build:native or set TALOS_HARBOR_BINARY")
    return Path(candidates[-1])


def talos_model(model_name: str | None, env: dict[str, str]) -> str:
    model = (model_name or "anthropic/claude-opus-5-5").split("/")[-1]
    return f"claude-code/{model}" if env.get("CLAUDE_CODE_OAUTH_TOKEN") else f"anthropic/{model}"


class Talos(BaseInstalledAgent):
    @staticmethod
    @override
    def name() -> str:
        return "talos"

    @override
    def get_version_command(self) -> str | None:
        return f"{REMOTE_BINARY} --version"

    @override
    def parse_version(self, stdout: str) -> str:
        return stdout.strip().removeprefix("Talos").strip()

    @override
    async def install(self, environment: BaseEnvironment) -> None:
        await self.exec_as_agent(environment, command="mkdir -p /tmp/talos-harbor")
        await environment.upload_file(local_binary(), REMOTE_BINARY)
        await self.exec_as_agent(environment, command=f"chmod 755 {REMOTE_BINARY} && {REMOTE_BINARY} --version")

    @override
    def populate_context_post_run(self, context: AgentContext) -> None:
        pass

    @override
    @with_prompt_template
    async def run(self, instruction: str, environment: BaseEnvironment, context: AgentContext) -> None:
        env = {name: os.environ[name] for name in FORWARDED if os.environ.get(name)}
        env.update({"TALOS_NO_ONBOARDING": "1", "TALOS_NO_UPDATE_CHECK": "1", "TALOS_DISABLE_AUTOUPDATE": "1",
            "TALOS_WORKSPACE_SESSIONS": "0", "TALOS_DEFAULT_TRUST": "trust", "NO_COLOR": "1"})
        model = shlex.quote(talos_model(self.model_name, env))
        await self.exec_as_agent(
            environment,
            command=f"{REMOTE_BINARY} -p {shlex.quote(instruction)} --model {model} --yolo 2>&1 | tee {LOG}",
            env=env,
        )
