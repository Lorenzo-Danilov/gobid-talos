import json
import subprocess
import sys
import unittest
from pathlib import Path

PACKAGE = str(Path(__file__).resolve().parents[1])
SERVER = f"""
import sys
sys.path.insert(0, {PACKAGE!r})
from talos import serve_graph

class Graph:
    def invoke(self, state, config):
        print("messaggio del grafo")
        if state.get("bene") == "rotto":
            raise ValueError("bene non trovato")
        return {{"testo": "scheda di " + state["bene"]}}

serve_graph(Graph(), "schede", "Scrive una scheda", {{"type": "object", "properties": {{"bene": {{"type": "string"}}}}}}, result=lambda state: state["testo"])
"""


class McpTest(unittest.TestCase):
    def test_graph_is_a_tool(self):
        requests = [
            {"id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18"}},
            {"method": "notifications/initialized"},
            {"id": 2, "method": "tools/list"},
            {"id": 3, "method": "tools/call", "params": {"name": "schede", "arguments": {"bene": "trattore"}}},
            {"id": 4, "method": "tools/call", "params": {"name": "schede", "arguments": {"bene": "rotto"}}},
            {"id": 5, "method": "altro"},
        ]
        done = subprocess.run([sys.executable, "-c", SERVER], input="".join(json.dumps({"jsonrpc": "2.0", **request}) + "\n" for request in requests), capture_output=True, text=True, timeout=30, check=True)
        answers = [json.loads(line) for line in done.stdout.splitlines()]
        self.assertEqual([answer["id"] for answer in answers], [1, 2, 3, 4, 5])
        self.assertEqual(answers[0]["result"]["protocolVersion"], "2025-06-18")
        self.assertEqual(answers[1]["result"]["tools"][0]["name"], "schede")
        self.assertEqual(answers[2]["result"]["content"][0]["text"], "scheda di trattore")
        self.assertTrue(answers[3]["result"]["isError"])
        self.assertIn("error", answers[4])
        self.assertIn("messaggio del grafo", done.stderr)


if __name__ == "__main__":
    unittest.main()
