import { cpSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dashboardBuild } from "./dashboard-files.mjs";

const source = dashboardBuild({ required: process.argv.includes("--required") }), destination = fileURLToPath(new URL("../dist/dashboard-app/", import.meta.url));
rmSync(destination, { recursive: true, force: true });
if (source) cpSync(source, destination, { recursive: true });
console.log(source ? "Dashboard: inclusa in dist." : "Dashboard: non inclusa, manca la compilazione in packages/dashboard/out o TALOS_DASHBOARD_BUILD.");
