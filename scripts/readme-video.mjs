import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { record } from "./readme-video/record.mjs";
import { renderVideo } from "./readme-video/render.mjs";
import { SCENARIOS } from "./readme-video/scenarios.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const LANGS = ["en", "it", "es", "de"];
export const videoPath = (name, lang) => join(root, "assets", "video", `${name}.${lang}.svg`);
const recordingPath = (name, lang) => join(root, "output", "readme-video", `${name}.${lang}.json`);

function option(args, name, fallback) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : fallback;
}

export function renderRecording(recording) {
  const scenario = SCENARIOS[recording.name];
  return renderVideo(recording, { title: `talos — ${scenario.folder ?? "shop"}`, still: !!scenario.still });
}

async function main() {
  const args = process.argv.slice(2);
  const names = option(args, "--only", Object.keys(SCENARIOS).join(",")).split(",");
  const langs = option(args, "--lang", LANGS.join(",")).split(",");
  const renderOnly = args.includes("--render-only");
  const talos = ["bun", join(root, "src", "index.ts"), "--model", "anthropic/claude-sonnet-4-6"];
  for (const name of names) for (const lang of langs) {
    const saved = recordingPath(name, lang);
    let recording;
    if (renderOnly && existsSync(saved)) recording = JSON.parse(readFileSync(saved, "utf8"));
    else {
      let attempt = 0;
      while (!recording) {
        try { recording = await record(SCENARIOS[name], lang, { root, talos }); }
        catch (error) { if (++attempt >= 2) throw error; console.error(`${name}.${lang}: retry after ${error.message.split("\n")[0]}`); }
      }
      mkdirSync(dirname(saved), { recursive: true });
      writeFileSync(saved, JSON.stringify(recording));
    }
    const svg = renderRecording(recording);
    mkdirSync(dirname(videoPath(name, lang)), { recursive: true });
    writeFileSync(videoPath(name, lang), svg);
    console.log(`${name}.${lang}: ${recording.frames.length} frames, ${(recording.frames.at(-1)?.t / 1000).toFixed(1)} s, ${Math.round(svg.length / 1024)} KB`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
