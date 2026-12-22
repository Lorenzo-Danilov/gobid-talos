import { readdirSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";

const UNIT_PATH = /^\.\/test\/[A-Za-z0-9._-]+\.test\.ts$/;

function normalizeUnitPath(raw) {
  const normalized = raw.replaceAll("\\", "/");
  const withPrefix = normalized.startsWith("./") ? normalized : `./${normalized}`;
  if (!UNIT_PATH.test(withPrefix)) {
    throw new Error(`file unit test non valido: ${raw}`);
  }
  if (!statSync(withPrefix).isFile()) throw new Error(`file unit test assente: ${raw}`);
  return withPrefix;
}

function selectShard(all, shard) {
  if (!shard) return all;
  const [index, total] = shard.split("/").map(Number);
  if (!/^\d+\/\d+$/.test(shard) || index < 1 || index > total) throw new Error(`gruppo di test non valido: ${shard}`);
  return all.filter((_, position) => position % total === index - 1);
}

let files;
try {
  const args = process.argv.slice(2);
  const shard = args.find((arg) => arg.startsWith("--shard="))?.slice("--shard=".length);
  const requested = args.filter((arg) => !arg.startsWith("--shard="));
  files = requested.length
    ? requested.map(normalizeUnitPath)
    : readdirSync("test")
        .filter((f) => f.endsWith(".test.ts"))
        .sort()
        .map((f) => normalizeUnitPath(`./test/${f}`));
  files = selectShard(files, shard);
} catch (err) {
  console.error(`[test:unit] ${(err instanceof Error ? err.message : String(err))}`);
  process.exit(1);
}

if (files.length === 0) {
  console.error("nessun file di test trovato in test/");
  process.exit(1);
}

const failed = [];
for (const file of files) {
  const bunArgs = ["test", file];
  const res = process.platform === "win32"
    ? spawnSync(process.env.ComSpec || "cmd.exe",
        ["/d", "/s", "/c", ["bun", ...bunArgs].join(" ")], { stdio: "inherit" })
    : spawnSync("bun", bunArgs, { stdio: "inherit" });
  if (res.error) {
    console.error(`[test:unit] impossibile avviare Bun: ${res.error.message}`);
    process.exit(1);
  }
  if (res.signal) {
    console.error(`[test:unit] Bun terminato dal segnale ${res.signal}`);
    process.exit(1);
  }
  if (res.status !== 0) failed.push(file);
}
console.log(`[test:unit] ${files.length - failed.length}/${files.length} file superati`);
if (failed.length) console.error(`[test:unit] File falliti:\n${failed.join("\n")}`);
process.exit(failed.length ? 1 : 0);
