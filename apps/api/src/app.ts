import path from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import compress from "@fastify/compress";
import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import swagger from "@fastify/swagger";
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider
} from "fastify-type-provider-zod";
import { openDatabase } from "@menu-today/db";
import { CaptureSessionStore } from "@menu-today/domain/capture";
import { createAuth, registerAuthRoutes } from "./auth.js";
import type { AppRuntime } from "./context.js";
import { registerSystemRoutes } from "./routes/system.js";
import { registerRecipeRoutes } from "./routes/recipes.js";
import { registerFoodRoutes } from "./routes/foods.js";
import { registerMenuRoutes } from "./routes/menus.js";
import { registerLogRoutes } from "./routes/logs.js";
import { registerSettingsRoutes } from "./routes/settings.js";
import { registerMemberRoutes } from "./routes/members.js";
import { registerFamilyRoutes } from "./routes/families.js";
import { registerCaptureRoutes } from "./routes/capture.js";
import { registerShareRoutes } from "./routes/shares.js";
import { registerAssistantRoutes } from "./routes/assistant.js";
import { registerBackupRoutes } from "./routes/backup.js";

export interface BuildAppOptions {
  dbPath?: string;
  photosDir?: string;
  authSecret?: string;
  baseURL?: string;
  trustedOrigins?: string[];
  enableDevCors?: boolean;
  logger?: boolean;
  rateLimitMax?: number;
  llmFetchImpl?: (body: string) => Promise<string>;
  registerExtraRoutes?: (
    app: FastifyInstance,
    runtime: AppRuntime
  ) => Promise<void>;
  onSettingsUpdated?: (timezone: string) => void;
}

export interface BuiltApp {
  app: FastifyInstance;
  runtime: AppRuntime;
}

export async function buildApp(options: BuildAppOptions = {}): Promise<BuiltApp> {
  const dbPath =
    options.dbPath ??
    process.env.DATABASE_PATH ??
    path.resolve(process.cwd(), "data/menu_today.db");
  const photosDir =
    options.photosDir ??
    process.env.PHOTOS_DIR ??
    path.resolve(process.cwd(), "data/photos");

  const dbCtx = openDatabase(dbPath);
  const auth = createAuth(dbCtx.db, {
    secret: options.authSecret,
    baseURL: options.baseURL,
    trustedOrigins: options.trustedOrigins
  });

  const runtime: AppRuntime = {
    db: dbCtx.db,
    sqlite: dbCtx.sqlite,
    auth,
    photosDir,
    dbPath,
    captureSessions: new CaptureSessionStore(),
    llmFetchImpl: options.llmFetchImpl
  };

  const app = Fastify({
    trustProxy: true,
    logger: options.logger ?? false
  });

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  await app.register(compress, { threshold: 1024 });

  const enableDevCors =
    options.enableDevCors ?? process.env.NODE_ENV !== "production";

  if (enableDevCors) {
    await app.register(cors, {
      credentials: true,
      origin: (origin, cb) => {
        if (!origin) {
          cb(null, true);
          return;
        }
        if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
          cb(null, true);
          return;
        }
        cb(new Error("Origin not allowed"), false);
      }
    });
  }

  await app.register(multipart, {
    limits: {
      files: 5,
      fileSize: 15 * 1024 * 1024
    }
  });

  await app.register(rateLimit, {
    global: true,
    max:
      options.rateLimitMax ??
      (Number.isFinite(Number(process.env.RATE_LIMIT_MAX)) && process.env.RATE_LIMIT_MAX !== ""
        ? Number(process.env.RATE_LIMIT_MAX)
        : 30),
    timeWindow: "1 minute",
    allowList: (req) => {
      const url = req.url;
      return !url.startsWith("/api/auth/") && !url.startsWith("/api/capture/");
    },
    errorResponseBuilder: (_req, context) => ({
      statusCode: 429,
      code: "RATE_LIMITED",
      message: `Rate limit exceeded. Retry after ${context.after}.`
    })
  });

  await app.register(swagger, {
    openapi: {
      openapi: "3.1.0",
      info: {
        title: "menutoday API",
        version: "0.1.0"
      }
    },
    transform: jsonSchemaTransform
  });

  app.setErrorHandler((err, _req, reply) => {
    const anyErr = err as {
      statusCode?: number;
      code?: string;
      validation?: Array<{ instancePath?: string; message?: string }>;
      message?: string;
    };

    if (anyErr.code === "FST_ERR_VALIDATION" || Array.isArray(anyErr.validation)) {
      const first = anyErr.validation?.[0];
      const field = first?.instancePath
        ? first.instancePath.replace(/^\//, "").replace(/\//g, ".")
        : undefined;
      return reply.status(400).send({
        code: "VALIDATION_ERROR",
        message: first?.message ?? anyErr.message ?? "Validation error",
        field
      });
    }

    if (anyErr.code === "FST_REQ_FILE_TOO_LARGE") {
      return reply.status(413).send({
        code: "PAYLOAD_TOO_LARGE",
        message: "Uploaded payload exceeded size limit."
      });
    }

    if (anyErr.statusCode === 429) {
      return reply.status(429).send({
        code: "RATE_LIMITED",
        message: anyErr.message ?? "Rate limit exceeded."
      });
    }

    const status =
      typeof anyErr.statusCode === "number" && anyErr.statusCode >= 400
        ? anyErr.statusCode
        : 500;
    return reply.status(status).send({
      code: status >= 500 ? "INTERNAL_ERROR" : "VALIDATION_ERROR",
      message: status >= 500 ? "Internal server error." : (anyErr.message ?? "Request failed.")
    });
  });

  await registerAuthRoutes(app, auth, runtime.sqlite);
  await registerSystemRoutes(app, runtime);
  await registerRecipeRoutes(app, runtime);
  await registerFoodRoutes(app, runtime);
  await registerMenuRoutes(app, runtime);
  await registerLogRoutes(app, runtime);
  await registerSettingsRoutes(app, runtime, options.onSettingsUpdated);
  await registerMemberRoutes(app, runtime);
  await registerFamilyRoutes(app, runtime);
  await registerCaptureRoutes(app, runtime);
  await registerShareRoutes(app, runtime);
  await registerAssistantRoutes(app, runtime);
  await registerBackupRoutes(app, runtime);

  if (options.registerExtraRoutes) {
    await options.registerExtraRoutes(app, runtime);
  }

  app.withTypeProvider<ZodTypeProvider>().get(
    "/api/openapi.json",
    { schema: { hide: true } },
    async () => app.swagger()
  );

  app.addHook("onClose", async () => {
    runtime.sqlite.close();
  });

  return { app, runtime };
}
