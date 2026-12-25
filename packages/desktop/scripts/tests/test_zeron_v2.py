import re
import unittest
from pathlib import Path

UI = Path(__file__).resolve().parents[2] / "apps/zgx/ui"
V2 = UI / "templates/zeron-v2"
REQUIRE = re.compile(r'^local (\w+) = require\("(@[^"]+)"\)', re.M)
ROOTS = {"@app/": "", "@ds/": "ds/"}


def module_path(name: str) -> str | None:
    for root, folder in ROOTS.items():
        if name.startswith(root):
            return folder + name[len(root):]
    return None


def exported(source: str) -> set[str]:
    return set(re.findall(r"^\s*(?:function )?M\.(\w+)\s*(?:=|\()", source, re.M)) | set(re.findall(r"^\s*(\w+) = ", source, re.M))


class ZeronV2Test(unittest.TestCase):
    def test_what_the_other_screens_call_is_in_the_copies_too(self) -> None:
        copies = {path.relative_to(V2).as_posix(): path for path in V2.rglob("*.luau")}
        self.assertIn("screens/chat/lane_tab.luau", copies)
        missing = []
        for path in [*(UI / "ds").rglob("*.luau"), *(UI / "screens").rglob("*.luau")]:
            relative = path.relative_to(UI).as_posix()
            source = copies.get(relative, path).read_text(encoding="utf-8")
            for local, module in REQUIRE.findall(source):
                target = module_path(module)
                copy = copies.get(f"{target}.luau") or copies.get(f"{target}/init.luau") if target else None
                if copy is None:
                    continue
                default = (UI / copy.relative_to(V2)).read_text(encoding="utf-8")
                theirs, ours = exported(default), exported(copy.read_text(encoding="utf-8"))
                for name in set(re.findall(rf"\b{local}\.(\w+)", source)) & theirs - ours:
                    missing.append(f"{relative}: {module} {name}")
        self.assertEqual(sorted(missing), [])


if __name__ == "__main__":
    unittest.main()
