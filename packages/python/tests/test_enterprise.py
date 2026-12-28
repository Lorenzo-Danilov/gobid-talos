import os
import secrets
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

HERE = Path(__file__).resolve()
sys.path.insert(0, str(HERE.parents[1]))

from talos import Enterprise, TalosError

SERVER = ("bun", str(HERE.parents[3] / "src" / "index.ts"), "enterprise", "serve")


class EnterpriseTest(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        root = Path(self.folder.name)
        self.project = "progetto-di-prova"
        (root / ".talos" / "projects" / self.project / "memory").mkdir(parents=True)
        self.port = 20000 + secrets.randbelow(20000)
        token = secrets.token_hex(24)
        environment = {**os.environ, "HOME": str(root), "TALOS_CONFIG_DIR": str(root / ".talos"), "TALOS_MANAGED_PERMISSIONS": str(root / "managed.json"),
                       "TALOS_BACKEND_PORT": str(self.port), "TALOS_BACKEND_MANAGE_TOKEN": token}
        process = subprocess.Popen(SERVER, env=environment, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        self.addCleanup(process.stdout.close)
        self.addCleanup(process.wait)
        self.addCleanup(process.terminate)
        self.assertIn("/api/admin", process.stdout.readline())
        self.talos = Enterprise(f"http://127.0.0.1:{self.port}", token)

    def test_everything_goes_through_one_call(self):
        self.assertIn("company.set", [item["name"] for item in self.talos.operations()])
        rules = self.talos.call("company.read")
        self.talos.call("company.set", revision=rules["revision"], set={"deniedModels": ["vietato/*"]})
        self.assertEqual(self.talos.call("company.read")["rules"], {"deniedModels": ["vietato/*"]})
        with self.assertRaises(TalosError) as failure:
            self.talos.call("company.set", revision=rules["revision"], set={})
        self.assertEqual(failure.exception.code, "conflict")

    def test_memories_as_a_graph(self):
        for name, body in (("lotti", "I lotti."), ("aste", "Vedi [[lotti]].")):
            self.talos.call("memory.save", project=self.project, name=name, description="Come lavora", type="reference", body=body)
        graph = self.talos.graph(self.project)
        self.assertEqual(len(graph["nodes"]), 2)
        self.assertEqual(graph["edges"], [{"from": "aste", "to": "lotti", "kind": "linked"}])
        with self.assertRaises(TalosError) as failure:
            next(self.talos.follow(self.project, "manca"))
        self.assertEqual(failure.exception.code, "not_found")

    def test_unsafe_or_missing_address(self):
        with self.assertRaises(TalosError):
            Enterprise("http://talos.example.com", "x" * 40)
        with self.assertRaises(TalosError) as failure:
            Enterprise("http://127.0.0.1:9", "x" * 40).call("rules.read")
        self.assertEqual(failure.exception.code, "OFFLINE")


if __name__ == "__main__":
    unittest.main()
