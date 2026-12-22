import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { HealthResponseSchema } from "@menu-today/domain";
import type { AppRuntime } from "../context.js";

export async function registerSystemRoutes(
  app: FastifyInstance,
  runtime: AppRuntime
): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    "/api/health",
    {
      schema: {
        tags: ["system"],
        response: {
          200: HealthResponseSchema
        }
      }
    },
    async () => {
      const row = runtime.sqlite
        .prepare("SELECT COUNT(*) AS count FROM users")
        .get() as { count: number };
      return {
        status: "ok" as const,
        db: "ok" as const,
        bootstrap_complete: row.count >= 1
      };
    }
  );
}
