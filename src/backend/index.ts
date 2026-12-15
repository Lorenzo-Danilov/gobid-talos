import { createBackend } from "./server.js";

async function runBackend(): Promise<void> {
  const backend = createBackend(process.env);
  const { host, port } = await backend.listen();
  process.stdout.write(`[backend] in ascolto su http://${host}:${port}  (WS: ws://${host}:${port}/ws)\n`);
  process.stdout.write(`[backend] modello di default: ${backend.config.model}\n`);

  const shutdown = async (sig: string) => {
    process.stdout.write(`\n[backend] ${sig}: chiusura...\n`);
    try {
      await backend.close();
    } finally {
      process.exit(0);
    }
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

runBackend().catch((err) => {
  process.stderr.write(`[backend] errore fatale: ${(err as Error).message}\n`);
  process.exit(1);
});
