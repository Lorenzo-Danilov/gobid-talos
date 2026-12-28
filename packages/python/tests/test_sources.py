import json
import sys
import tempfile
import unittest
import urllib.error
import urllib.request
from pathlib import Path

from talos import Sources, TalosError

ROOT = Path(__file__).resolve().parents[3]
COMMAND = ("bun", str(ROOT / "src" / "index.ts"))


class SourcesTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.homes = [self.root / name for name in ("uno", "due")]
        for home in self.homes:
            (home / ".talos").mkdir(parents=True)
        self.env = {"HOME": str(self.homes[0]), "USERPROFILE": str(self.homes[0]), "TALOS_CONFIG_DIR": ""}

    def refused(self, sources, reason):
        with self.assertRaisesRegex(TalosError, reason) as caught:
            Sources(sources, env=self.env)
        self.assertEqual(caught.exception.code, "SOURCES")

    def test_a_list_is_checked_before_anything_starts(self):
        self.refused([], "almeno un Talos")
        self.refused([{"name": "Ufficio"}, {"name": "ufficio "}], "gia' questo nome")
        self.refused([{"name": "a", "porta": "1"}], "sconosciuto porta")
        self.refused([{"name": "a", "url": "https://a.example"}], "tokenEnv")
        self.refused([{"name": "a", "token": "x"}], "insieme a url")

    def test_the_saved_list_never_holds_tokens(self):
        saved = self.homes[0] / ".talos" / "sources.json"
        self.assertEqual(Sources(env=self.env).names, ["Questo computer"])
        saved.write_text(json.dumps([{"name": "Portatile"}, {"name": "Server", "url": "https://talos.example", "tokenEnv": "CHIAVE_VUOTA"}]))
        sources = Sources(env=self.env)
        self.assertEqual(sources.names, ["Portatile", "Server"])
        with self.assertRaises(TalosError) as caught:
            sources.get("Server")
        self.assertEqual(caught.exception.code, "TOKEN")
        saved.write_text(json.dumps([{"name": "Server", "url": "https://talos.example", "token": "x"}]))
        self.refused(None, "non scrivere il token")

    def test_two_talos_stay_separate_and_close_together(self):
        listed = [{"name": "Uno"}, {"name": "Due", "home": str(self.homes[1])}, {"name": "Spento", "url": "http://127.0.0.1:9", "token": "x"}]
        with Sources(listed, command=COMMAND, env=self.env) as sources:
            second = sources.get("Due")
            second.call("settings.set", revision=second.call("settings.read")["revision"], set={"model": "uno/b"})
            answers = sources.call_all("settings.read")
            self.assertIn('"model": "uno/b"', json.dumps(answers["Due"].value))
            self.assertNotIn('"model": "uno/b"', json.dumps(answers["Uno"].value))
            self.assertEqual((answers["Uno"].ok, answers["Spento"].ok, answers["Spento"].code), (True, False, "OFFLINE"))
            sources.talos("Due").close()
            address = second._base
        with self.assertRaises(urllib.error.URLError):
            urllib.request.urlopen(address)

    def test_an_old_talos_is_recognised_before_it_is_started(self):
        trace = self.root / "avviato"
        old = self.root / "vecchio.py"
        old.write_text(f"import sys\nprint('Talos') if '--help' in sys.argv else open({str(trace)!r}, 'w').close()\n")
        with self.assertRaises(TalosError) as caught:
            Sources(command=(sys.executable, str(old)), env=self.env).get()
        self.assertEqual(caught.exception.code, "PROTOCOL")
        self.assertFalse(trace.exists())


if __name__ == "__main__":
    unittest.main()
