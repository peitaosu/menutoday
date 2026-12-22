import fs from "node:fs";
import path from "node:path";
import { createClient } from "@hey-api/openapi-ts";
import { buildApp } from "../apps/api/src/app.js";

const clientDir = path.resolve(process.cwd(), "packages/api-client");
const specPath = path.join(clientDir, "openapi.json");

const { app } = await buildApp({ dbPath: ":memory:" });
try {
  await app.ready();
  const spec = app.swagger();
  fs.writeFileSync(specPath, `${JSON.stringify(spec, null, 2)}\n`, "utf8");
} finally {
  await app.close();
}

await createClient({
  input: specPath,
  output: path.join(clientDir, "src/generated"),
  plugins: [
    "@hey-api/typescript",
    "@hey-api/sdk",
    "@tanstack/react-query"
  ]
});

console.log("Generated OpenAPI spec and packages/api-client SDK + TanStack Query hooks.");
