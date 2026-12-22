import { test } from "node:test";
import assert from "node:assert/strict";
import { CAPTURE_SCRIPT, powerShellErrorText } from "../src/tools/computer-capture.js";

const CLIXML = "#< CLIXML\r\n<Objs Version=\"1.1.0.1\" xmlns=\"http://schemas.microsoft.com/powershell/2004/04\"><Obj S=\"progress\" RefId=\"0\"><PR N=\"Record\"><AV>Preparazione dei moduli per il primo utilizzo.</AV></PR></Obj>"
  + "<S S=\"Error\">Attached window is minimized or hidden_x000D__x000A_</S><S S=\"Error\">In riga:30 car:98_x000D__x000A_</S>"
  + "<S S=\"Error\">+ ... throw 'x' ..._x000D__x000A_</S><S S=\"Error\">    + CategoryInfo : OperationStopped_x000D__x000A_</S></Objs>";

test("PowerShell CLIXML errors become the plain message without progress noise", () => {
  assert.equal(powerShellErrorText(CLIXML), "Attached window is minimized or hidden");
  assert.equal(powerShellErrorText("  plain failure \n"), "plain failure");
});

test("window capture no longer requires the foreground and falls back to PrintWindow", () => {
  assert.doesNotMatch(CAPTURE_SCRIPT, /must be visible and in foreground/);
  assert.match(CAPTURE_SCRIPT, /PrintWindow\(\$window, \$dc, 2\)/);
  assert.match(CAPTURE_SCRIPT, /\$ProgressPreference = 'SilentlyContinue'/);
  assert.match(CAPTURE_SCRIPT, /\[Math\]::Min\(1\.0,/);
});
