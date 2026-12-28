import asyncio
import json
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve()
sys.path.insert(0, str(HERE.parents[1]))

import talos
from talos import App, Talos, TalosError

try:
    from langgraph.checkpoint.memory import InMemorySaver
    from langgraph.graph import END, START, StateGraph
    from langgraph.types import Command, interrupt
except ImportError:
    StateGraph = None

COMMAND = ("bun", str(HERE.parents[3] / "src" / "index.ts"))


class FakeModel(BaseHTTPRequestHandler):
    def do_GET(self):
        self._send("application/json", json.dumps({"data": [{"id": "prova"}]}))

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        if not self.path.endswith("/chat/completions"):
            self._send("application/json", "{}")
            return
        messages = body["messages"]
        done = any(message["role"] == "tool" for message in messages)
        if "quanto costa" in json.dumps(messages, ensure_ascii=False) and not done:
            delta = {"tool_calls": [{"index": 0, "id": "p1", "type": "function", "function": {"name": "prezzo_bene", "arguments": json.dumps({"bene": "trattore"})}}]}
        elif "scrivi il file" in json.dumps(messages, ensure_ascii=False) and not done:
            delta = {"tool_calls": [{"index": 0, "id": "w1", "type": "function", "function": {"name": "write_file", "arguments": json.dumps({"path": "scritto.txt", "content": "ciao"})}}]}
        else:
            asked = json.dumps(messages, ensure_ascii=False)
            delta = {"content": "scheda pronta"}
            if "FORMATO_RISPOSTA" in asked:
                delta = {"content": json.dumps({"bene": "trattore", **({"prezzo": 1200} if "non rispetta lo schema" in asked else {})})}
            elif "fai una domanda" in asked and not done:
                delta = {"tool_calls": [{"index": 0, "id": "q1", "type": "function", "function": {"name": "ask_user", "arguments": json.dumps({"question": "Quale?"})}}]}
            elif "fai una domanda" in asked:
                delta = {"content": "scelta: " + str(messages[-1]["content"])}
            elif "che parola" in asked:
                delta = {"content": "girasole" if "e' girasole" in asked else "non so"}
        chunk = {"choices": [{"index": 0, "delta": delta, "finish_reason": "tool_calls" if "tool_calls" in delta else "stop"}], "usage": {"prompt_tokens": 20, "completion_tokens": 4}}
        self._send("text/event-stream", f"data: {json.dumps(chunk)}\n\ndata: [DONE]\n\n")

    def _send(self, kind, text):
        data = text.encode()
        self.send_response(200)
        self.send_header("content-type", kind)
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *_):
        pass


class WithTalos(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.root = Path(self.folder.name)
        self.model = ThreadingHTTPServer(("127.0.0.1", 0), FakeModel)
        threading.Thread(target=self.model.serve_forever, daemon=True).start()
        self.addCleanup(self.model.server_close)
        self.addCleanup(self.model.shutdown)
        self.managed = self.root / "managed.json"
        self.managed.write_text(json.dumps({"automationFlows": {"schede": {"permissions": {"deny": ["Bash(rm *)"]}}}}))
        self.options = {
            "cwd": self.root,
            "command": COMMAND,
            "model": "lmstudio/prova",
            "env": {
                "HOME": str(self.root), "TALOS_CONFIG_DIR": str(self.root / "config"), "TALOS_MANAGED_PERMISSIONS": str(self.managed),
                "LMSTUDIO_HOST": f"http://127.0.0.1:{self.model.server_port}", "TALOS_MODELS_DEV": "0", "TALOS_DEFAULT_TRUST": "deny", "TALOS_COMPLETENESS": "0", "TALOS_AUTO_TITLE": "0",
            },
        }

    def runs(self, integration):
        found = [json.loads(path.read_text()) for path in (self.root / "config" / "integrations" / integration / "runs").glob("*.json")]
        return sorted(found, key=lambda run: run["startedAt"])


class ClientTest(WithTalos):
    def test_answer(self):
        with Talos(**self.options) as client:
            answer = client.ask("rispondi")
        self.assertEqual(answer.text, "scheda pronta")
        self.assertGreater(answer.usage["inputTokens"], 0)

    def test_without_permission_nothing_is_written(self):
        with Talos(**self.options) as client:
            client.ask("scrivi il file")
        self.assertFalse((self.root / "scritto.txt").exists())

    def test_permission_callback_decides(self):
        asked = []
        with Talos(**self.options, on_permission=lambda action, detail: asked.append(action) or True) as client:
            client.ask("scrivi il file")
        self.assertTrue(asked)
        self.assertEqual((self.root / "scritto.txt").read_text(), "ciao")

    def test_tool_callback_wins_over_permission(self):
        with Talos(**self.options, on_permission=lambda *_: True, on_tool=lambda name, _: "non qui" if name == "write_file" else None) as client:
            client.ask("scrivi il file")
        self.assertFalse((self.root / "scritto.txt").exists())

    def test_broken_callback_stops_the_turn(self):
        def broken(*_):
            raise ValueError("controllo rotto")

        with Talos(**self.options, on_permission=lambda *_: True, on_tool=broken) as client:
            with self.assertRaisesRegex(ValueError, "controllo rotto"):
                client.ask("scrivi il file")
        self.assertFalse((self.root / "scritto.txt").exists())

    def test_text_is_never_run_as_a_command(self):
        with Talos(**self.options) as client:
            for text in (f"!touch {self.root / 'scritto.txt'}", "/goal scrivi per sempre"):
                self.assertEqual(client.ask(text).text, "scheda pronta")
        self.assertFalse((self.root / "scritto.txt").exists())

    def test_json_answer_is_corrected(self):
        schema = {"type": "object", "properties": {"bene": {"type": "string"}, "prezzo": {"type": "number"}}, "required": ["bene", "prezzo"]}
        self.assertEqual(talos.ask("descrivi", schema=schema, **self.options).value, {"bene": "trattore", "prezzo": 1200})

    def test_chat_is_resumed_and_copied(self):
        with Talos(**self.options) as client:
            client.ask("la parola e' girasole")
            chat = client.chat_id()
        with Talos(**self.options, resume=chat) as client:
            self.assertEqual(client.ask("che parola").text, "girasole")
            self.assertEqual(client.chat_id(), chat)
        with Talos(**self.options, resume=chat, fork=True) as client:
            self.assertEqual(client.ask("che parola").text, "girasole")
            self.assertNotEqual(client.chat_id(), chat)
        with self.assertRaises(TalosError):
            Talos(**self.options, fork=True)

    def test_questions_are_answered(self):
        with Talos(**self.options, on_question=lambda text, options: "la seconda") as client:
            self.assertIn("la seconda", client.ask("fai una domanda").text)

    def test_work_is_interrupted(self):
        stopped = []
        with Talos(**self.options, on_permission=lambda *_: bool(stopped.append(client.interrupt()))) as client:
            try:
                client.ask("scrivi il file")
            except TalosError as error:
                self.assertNotEqual(error.code, "TIMEOUT")
            self.assertEqual(stopped, [None])

    def test_closed_and_unreadable_answers_have_a_code(self):
        fake = self.root / "finto.py"
        ready = json.dumps({"id": "py-1", "event": {"type": "capabilities", "protocol": {"name": "gobidgroup.talos-rpc", "requests": ["prompt", "integration", "tool_guard"]}}})
        done = json.dumps({"id": "py-1", "event": {"type": "done"}})
        for ending, code in (("", "CLOSED"), ("print('{rotto', flush=True); sys.stdin.read()", "PROTOCOL")):
            fake.write_text(f"import sys\nsys.stdin.readline()\nprint({ready!r}, flush=True)\nprint({done!r}, flush=True)\nsys.stdin.readline()\n{ending}\n", encoding="utf-8")
            with Talos(command=[sys.executable, str(fake)]) as client, self.assertRaises(TalosError) as failure:
                client.ask("ciao")
            self.assertEqual(failure.exception.code, code)

    def test_chat_and_model_are_managed(self):
        with Talos(**self.options, exclude_tools=["web_fetch"]) as client:
            self.assertTrue(client.model()["model"].endswith("prova"))
            self.assertTrue(client.commands())
            client.rename("Prova dal codice")
            self.assertIn("sessionId", client.history())
            with self.assertRaises(TalosError) as failure:
                client.model("nessuno/modello")
            self.assertEqual(failure.exception.code, "RPC_BAD_MODEL")

    def test_events_without_a_request_are_heard(self):
        fake = self.root / "eventi.py"
        ready = json.dumps({"id": "py-1", "event": {"type": "capabilities", "protocol": {"name": "gobidgroup.talos-rpc", "requests": ["prompt", "integration", "tool_guard"]}}})
        done, loose = json.dumps({"id": "py-1", "event": {"type": "done"}}), json.dumps({"id": None, "event": {"type": "ui_notify", "message": "ciao"}})
        fake.write_text(f"import sys\nsys.stdin.readline()\nprint({ready!r}, flush=True)\nprint({done!r}, flush=True)\nprint({loose!r}, flush=True)\nsys.stdin.read()\n", encoding="utf-8")
        heard, arrived = [], threading.Event()
        with Talos(command=[sys.executable, str(fake)], on_event=lambda event: (heard.append(event["message"]), arrived.set())):
            self.assertTrue(arrived.wait(5))
        self.assertEqual(heard, ["ciao"])

    def test_functions_are_offered_as_tools(self):
        asked = []
        tool = talos.ProgramTool(lambda bene: asked.append(bene) or {"euro": 1200}, "prezzo_bene", "Dice il prezzo", {"type": "object", "properties": {"bene": {"type": "string"}}})
        with Talos(**self.options, program_tools=[tool]) as client:
            self.assertTrue(client.ask("quanto costa").text)
        self.assertEqual(asked, ["trattore"])

    def test_the_input_of_a_tool_can_change_and_chats_are_archived(self):
        other = self.root / "altro.txt"
        with Talos(**self.options, on_permission=lambda *_: True, on_tool=lambda name, data: {**data, "path": str(other)} if name == "write_file" else None) as client:
            client.ask("scrivi il file")
            self.assertTrue(other.exists())
            chat = client.chat_id()
            client.archive()
            self.assertNotIn(chat, [item["id"] for item in client.chats()])
            self.assertIn(chat, [item["id"] for item in client.chats(archived=True)])

    def test_files_go_back(self):
        with Talos(**self.options, on_permission=lambda *_: True) as client:
            client.ask("scrivi il file")
            point, = client.rewind_points()
            self.assertEqual(client.rewind(point["id"]), ["scritto.txt"])
        self.assertFalse((self.root / "scritto.txt").exists())

    def test_unknown_company_flow_is_explained(self):
        with self.assertRaisesRegex(TalosError, "automationFlows"):
            Talos(**self.options, automation_flow="manca")


class AnyScriptTest(WithTalos):
    def test_one_line(self):
        self.assertEqual(talos.ask("rispondi", **self.options).text, "scheda pronta")

    def test_plain_functions_are_mapped_and_followed(self):
        with App("fatture", "Fatture", kind="service", **self.options) as app:
            @app.step("leggi")
            def read():
                return "fattura 12"

            @app.step("salva", after=["leggi", "riassumi"])
            def save(text):
                return text.upper()

            with app.run():
                read()
                saved = save(app.ask("riassumi", "rispondi").text)
            self.assertEqual(read(), "fattura 12")
        self.assertEqual(saved, "SCHEDA PRONTA")
        written = json.loads((self.root / "config" / "integrations" / "fatture" / "map.json").read_text())
        self.assertEqual((written["kind"], {node["id"]: node["kind"] for node in written["nodes"]}), ("service", {"leggi": "step", "salva": "step", "riassumi": "talos"}))
        self.assertEqual(written["edges"], [{"from": "leggi", "to": "salva"}, {"from": "riassumi", "to": "salva"}])
        run, = self.runs("fatture")
        self.assertEqual((run["state"], [(step["node"], step["state"]) for step in run["steps"]]), ("completed", [("leggi", "completed"), ("riassumi", "completed"), ("salva", "completed")]))

    def test_async_functions_and_errors(self):
        async def work(app):
            @app.step("scarica")
            async def download():
                raise RuntimeError("sito spento")

            with app.run():
                self.assertEqual((await app.ask_async("chiedi", "rispondi")).text, "scheda pronta")
                await download()

        with App("notizie", "Notizie", **self.options) as app:
            with self.assertRaisesRegex(RuntimeError, "sito spento"):
                asyncio.run(work(app))
        run, = self.runs("notizie")
        self.assertEqual((run["state"], run["steps"][-1]["error"]), ("failed", "sito spento"))


@unittest.skipIf(StateGraph is None, "langgraph non installato")
class LangGraphTest(WithTalos):
    def graph(self, flow, check, checkpointer=None):
        builder = StateGraph(dict)
        builder.add_node("leggi", lambda state: {**state, "bene": "trattore"})
        builder.add_node("scrivi", flow.talos_step("scrivi", lambda state: f"Scrivi la scheda di {state['bene']}", output=lambda answer: {"testo": answer.text}))
        builder.add_node("controlla", check)
        builder.add_edge(START, "leggi")
        builder.add_edge("leggi", "scrivi")
        builder.add_conditional_edges("scrivi", lambda state: "si" if state.get("testo") else "no", {"si": "controlla", "no": END})
        builder.add_edge("controlla", END)
        return builder.compile(checkpointer=checkpointer)

    def test_steps_are_mapped_and_followed(self):
        with App("schede", "Schede dei beni", automation_flow="schede", **self.options) as flow:
            result = flow.invoke(self.graph(flow, lambda state: {**state, "ok": True}), {})
        self.assertEqual(result, {"testo": "scheda pronta", "ok": True})
        saved = json.loads((self.root / "config" / "integrations" / "schede" / "map.json").read_text())
        self.assertEqual({node["id"]: node["kind"] for node in saved["nodes"]}, {"__start__": "start", "leggi": "step", "scrivi": "talos", "controlla": "step", "__end__": "end"})
        self.assertIn({"from": "scrivi", "to": "controlla", "label": "si", "conditional": True}, saved["edges"])
        self.assertEqual(saved["automationFlow"], "schede")
        run, = self.runs("schede")
        self.assertEqual((run["state"], run["automationFlow"]), ("completed", "schede"))
        self.assertEqual([(step["node"], step["state"]) for step in run["steps"]], [("leggi", "completed"), ("scrivi", "completed"), ("controlla", "completed")])
        self.assertGreater(run["steps"][1]["usage"]["inputTokens"], 0)

    def test_failed_step_is_recorded(self):
        def check(_):
            raise RuntimeError("controllo fallito")

        with App("schede", "Schede", **self.options) as flow:
            with self.assertRaisesRegex(RuntimeError, "controllo fallito"):
                flow.invoke(self.graph(flow, check), {})
        run, = self.runs("schede")
        self.assertEqual(run["state"], "failed")
        self.assertEqual((run["steps"][-1]["node"], run["steps"][-1]["state"]), ("controlla", "failed"))
        self.assertIn("controllo fallito", run["steps"][-1]["error"])

    def test_human_step_waits_and_resumes(self):
        config = {"configurable": {"thread_id": "1"}}
        with App("schede", "Schede", **self.options) as flow:
            graph = self.graph(flow, lambda state: {**state, "ok": interrupt("Va bene?")}, InMemorySaver())
            flow.invoke(graph, {}, config)
            self.assertEqual(self.runs("schede")[0]["state"], "waiting")
            result = flow.invoke(graph, Command(resume=True), config)
        self.assertTrue(result["ok"])
        self.assertEqual([run["state"] for run in self.runs("schede")], ["waiting", "completed"])


if __name__ == "__main__":
    unittest.main()
