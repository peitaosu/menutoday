import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildApp } from "../apps/api/src/app.js";
import { importHowToCook } from "../scripts/build-htc.js";
import { seedNutritionReference } from "../scripts/build-nutrition-reference.js";

process.env.ASSISTANT_API_URL = "http://127.0.0.1:3999/v1/chat/completions";
process.env.ASSISTANT_API_KEY = randomUUID();
process.env.ASSISTANT_MODEL = "e2e-mock";

const photosDir = await mkdtemp(path.join(tmpdir(), "menutoday-e2e-"));
const { app, runtime } = await buildApp({
  dbPath: ":memory:",
  photosDir,
  authSecret: randomUUID(),
  baseURL: "http://127.0.0.1:3100",
  trustedOrigins: ["http://127.0.0.1:3100"],
  rateLimitMax: 100000
});

app.addHook("onClose", async () => rm(photosDir, { recursive: true, force: true }));
process.once("SIGTERM", () => void app.close());
process.once("SIGINT", () => void app.close());
seedNutritionReference(runtime.db);
await importHowToCook(runtime.db, {
  sourceRoot: path.resolve("sources/HowToCook"),
  photosRootDir: photosDir,
  limit: 15,
  processPhotos: false
});
await app.listen({ host: "127.0.0.1", port: 3101 });
