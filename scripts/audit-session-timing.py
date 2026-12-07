"""Offline timing audit. Timestamps are persistence boundaries, not provider spans."""
import argparse
from collections import Counter
from datetime import datetime
from pathlib import Path
import json
import hashlib

parser = argparse.ArgumentParser()
parser.add_argument("session", type=Path)
parser.add_argument("--since", required=True, help="ISO timestamp including timezone")
parser.add_argument("--until", help="Optional inclusive ISO cutoff including timezone")
parser.add_argument("--output", type=Path, required=True)
args = parser.parse_args()
since = datetime.fromisoformat(args.since)
cutoff = datetime.fromisoformat(args.until) if args.until else datetime.now().astimezone()
if since.utcoffset() is None or cutoff.utcoffset() is None:
    parser.error("timestamps must include a timezone")
rows = []
invalid = 0
source = args.session.read_bytes()
for number, line in enumerate(source.decode("utf-8").splitlines(), 1):
    try:
        row = json.loads(line)
        if isinstance(row.get("ts"), (int, float)) and row["ts"] <= cutoff.timestamp() * 1000:
            rows.append({**row, "line": number})
    except json.JSONDecodeError:
        invalid += 1

def clock(ts):
    return datetime.fromtimestamp(ts / 1000, since.tzinfo).isoformat(timespec="seconds")

def text_of(row):
    return "\n".join(p.get("text", "") for p in row.get("message", {}).get("content", []) if p.get("type") == "text")

def brief(call):
    inp = call.get("input", {})
    if call["name"] == "tool_invoke":
        return {**call, "name": inp.get("name", "tool_invoke"), "input": inp.get("arguments", inp.get("input", {}))}
    return call

turns = []
turn = None
previous = None
for row in rows:
    msg = row.get("message")
    if not msg:
        continue
    role = msg["role"]
    if role == "user":
        if turn:
            turns.append(turn)
        prompt = text_of(row)
        goal = next((line[6:] for line in prompt.splitlines() if line.startswith("GOAL: ")), prompt)
        turn = {"start": row["ts"], "end": row["ts"], "line": row["line"], "goal": goal[:500],
                "assistantSteps": 0, "calls": [], "batches": [], "waitingForAssistantMs": 0,
                "toolAndHooksMs": 0, "textOnly": [], "errors": [], "tailRole": role,
                "pendingToolIds": [], "finalTextRecorded": False}
        previous = row
        continue
    if not turn:
        previous = row
        continue
    delta = max(0, row["ts"] - previous["ts"]) if previous else 0
    turn["end"] = row["ts"]
    turn["tailRole"] = role
    if role == "assistant":
        turn["assistantSteps"] += 1
        turn["waitingForAssistantMs"] += delta
        calls = [brief(p) for p in msg.get("content", []) if p.get("type") == "tool_call"]
        turn["pendingToolIds"] = [call.get("id") for call in calls]
        turn["finalTextRecorded"] = not calls and bool(text_of(row).strip())
        batch = {"at": clock(row["ts"]), "line": row["line"], "gapMs": delta, "tools": [c["name"] for c in calls]}
        turn["batches"].append(batch)
        for call in calls:
            inp = call.get("input", {})
            target = inp.get("path", inp.get("command", inp.get("code", inp.get("query", inp.get("pattern", inp.get("castle", ""))))))
            turn["calls"].append({"at": batch["at"], "name": call["name"], "target": str(target)[:320], "id": call.get("id")})
        if not calls:
            turn["textOnly"].append({"at": clock(row["ts"]), "line": row["line"], "text": text_of(row)[-1800:]})
    elif role == "tool":
        turn["toolAndHooksMs"] += delta
        received = {part.get("callId") for part in msg.get("content", []) if part.get("type") == "tool_result"}
        turn["pendingToolIds"] = [call_id for call_id in turn["pendingToolIds"] if call_id not in received]
        if turn["batches"]:
            turn["batches"][-1]["toolAndHooksMs"] = delta
        for part in msg.get("content", []):
            if part.get("isError"):
                turn["errors"].append({"at": clock(row["ts"]), "id": part.get("callId"), "output": part.get("output", "")[:350]})
    previous = row
if turn:
    turns.append(turn)

result = {"session": str(args.session), "since": since.isoformat(), "snapshotAt": cutoff.isoformat(),
          "sourceSha256": hashlib.sha256(source).hexdigest(), "invalidLines": invalid, "turns": []}
for turn in turns:
    if turn["end"] < since.timestamp() * 1000:
        continue
    counts = Counter(c["name"] for c in turn["calls"])
    turn.update({"startedAt": clock(turn["start"]), "lastEventAt": clock(turn["end"]),
                 "elapsedMs": turn["end"] - turn["start"], "toolCounts": dict(counts),
                 "multiCallBatches": sum(len(b["tools"]) > 1 for b in turn["batches"])})
    result["turns"].append(turn)
args.output.parent.mkdir(parents=True, exist_ok=True)
args.output.write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")
print(json.dumps({**{k: v for k, v in result.items() if k != "turns"}, "turns": [
    {k: v for k, v in turn.items() if k not in ("calls", "batches", "textOnly", "errors")} |
    {"errorCount": len(turn["errors"]), "textOnlyCount": len(turn["textOnly"])} for turn in result["turns"]
]}, ensure_ascii=False, indent=2))
