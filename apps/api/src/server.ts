import fs from "node:fs";
import path from "node:path";
import { buildApp } from "./app.js";
import { HouseholdScheduler } from "./scheduler.js";

for (const envFile of ["../../.env", "../../.env.local"]) {
  const envPath = path.resolve(process.cwd(), envFile);
  if (fs.existsSync(envPath)) {
    process.loadEnvFile(envPath);
  }
}

const port = Number(process.env.PORT ?? 3001);
let scheduler: HouseholdScheduler | null = null;

const { app, runtime } = await buildApp({
  logger: true,
  onSettingsUpdated: (tz) => {
    scheduler?.start(tz);
  }
});

scheduler = new HouseholdScheduler(runtime);
scheduler.start();

app.addHook("onClose", async () => {
  scheduler?.stop();
});

const userRow = runtime.sqlite
  .prepare("SELECT COUNT(*) AS count FROM users")
  .get() as { count: number };

const bootstrapComplete = userRow.count >= 1;
const requestedHost = process.env.HOST ?? "0.0.0.0";
const host =
  bootstrapComplete || Boolean(process.env.AUTH_BOOTSTRAP_TOKEN)
    ? requestedHost
    : "127.0.0.1";

await app.listen({ port, host });
