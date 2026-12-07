import { setTimeout as delay } from "node:timers/promises";
import type { BackgroundManager } from "./background.js";

export async function stopExitWork(manager: BackgroundManager, stopAgents: () => void, stopTurn: () => void): Promise<void> {
  stopTurn();
  stopAgents();
  for (const task of manager.snapshots()) if (task.status === "running") manager.kill(task.id);
  await delay(600);
  const remaining = manager.snapshots().filter(task => task.status === "running");
  for (const task of remaining) manager.kill(task.id);
  if (remaining.length) await delay(600);
}
