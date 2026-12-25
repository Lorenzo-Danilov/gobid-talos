import importlib.util
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("zgx_i18n", ROOT / "apps" / "zgx" / "tools" / "i18n.py")
i18n = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(i18n)


class ScriptsTest(unittest.TestCase):
    def test_generated_snapshot_is_data_and_hand_written_demos_are_checked(self):
        found = {os.path.relpath(path, i18n.UI) for path in i18n.scripts()}
        self.assertTrue((Path(i18n.UI) / "demos" / "files_snapshot.luau").exists())
        self.assertNotIn(os.path.join("demos", "files_snapshot.luau"), found)
        self.assertIn(os.path.join("demos", "files.luau"), found)

    def test_only_the_generated_file_is_left_out(self):
        with tempfile.TemporaryDirectory() as folder:
            for name in ("demos/files_snapshot.luau", "demos/altro.luau", "screens/files_snapshot.luau"):
                path = Path(folder) / name
                path.parent.mkdir(exist_ok=True)
                path.write_text('ui.t("chiave.%s")\n' % path.parent.name, encoding="utf-8")
            with mock.patch.object(i18n, "SCRIPTS", folder), mock.patch.object(i18n, "UI", folder):
                self.assertEqual(set(i18n.used_keys()), {"chiave.demos", "chiave.screens"})

    def test_every_key_the_app_uses_exists(self):
        known = set(i18n.flat(i18n.load(i18n.SOURCE)))
        self.assertEqual([key for key in i18n.used_keys() if "{" not in key and key not in known], [])


if __name__ == "__main__":
    unittest.main()
