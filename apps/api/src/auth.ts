import crypto from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type Database from "better-sqlite3";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { fromNodeHeaders } from "better-auth/node";
import {
  accounts,
  sessions,
  users,
  verifications,
  type AppDb
} from "@menu-today/db";

export interface AuthMember {
  id: string;
  name: string;
  email: string;
}

export function createAuth(db: AppDb, options?: { secret?: string; baseURL?: string; trustedOrigins?: string[] }) {
  const secret =
    options?.secret ??
    process.env.AUTH_SECRET ??
    "menu-today-dev-only-secret-change-in-production-32chars";
  const baseURL =
    options?.baseURL ?? process.env.BETTER_AUTH_URL ?? "http://localhost:3001";

  return betterAuth({
    secret,
    baseURL,
    basePath: "/api/auth",
    database: drizzleAdapter(db, {
      provider: "sqlite",
      schema: {
        user: users,
        session: sessions,
        account: accounts,
        verification: verifications
      }
    }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 6
    },
    trustedOrigins: options?.trustedOrigins ??
      [
        process.env.BETTER_AUTH_URL,
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:3001",
        "http://127.0.0.1:3001"
      ].filter((origin): origin is string => Boolean(origin)),
    advanced: {
      defaultCookieAttributes: {
        sameSite: "lax",
        httpOnly: true,
        secure: (process.env.BETTER_AUTH_URL ?? "").startsWith("https")
      }
    }
  });
}

export type AppAuth = ReturnType<typeof createAuth>;

export async function getSessionMember(
  auth: AppAuth,
  req: FastifyRequest
): Promise<AuthMember | null> {
  try {
    const result = await auth.api.getSession({
      headers: fromNodeHeaders(req.headers)
    });
    if (!result?.user) return null;
    return {
      id: result.user.id,
      name: result.user.name,
      email: result.user.email
    };
  } catch {
    return null;
  }
}

function isLoopbackIp(ip: string | undefined): boolean {
  if (!ip) return false;
  return ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
}

function timingSafeTokenMatch(expected: string, actual: string): boolean {
  const expectedBuf = Buffer.from(expected, "utf8");
  const actualBuf = Buffer.from(actual, "utf8");
  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

export async function registerAuthRoutes(
  app: FastifyInstance,
  auth: AppAuth,
  sqlite?: Database.Database
): Promise<void> {
  await app.register(async (scope) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser("*", (_req, payload, done) => {
      done(null, payload);
    });

    scope.route({
      method: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      url: "/api/auth/*",
      schema: { hide: true },
      handler: async (request, reply) => {
        const bootstrapToken = process.env.AUTH_BOOTSTRAP_TOKEN;
        if (
          sqlite &&
          bootstrapToken &&
          request.method === "POST" &&
          request.url.startsWith("/api/auth/sign-up") &&
          !isLoopbackIp(request.ip)
        ) {
          const row = sqlite
            .prepare("SELECT COUNT(*) AS count FROM users")
            .get() as { count: number };
          if (row.count === 0) {
            const supplied = String(
              request.headers["x-bootstrap-token"] ?? ""
            );
            if (!timingSafeTokenMatch(bootstrapToken, supplied)) {
              return reply.status(401).send({
                code: "UNAUTHORIZED",
                message: "Valid AUTH_BOOTSTRAP_TOKEN required for remote bootstrap."
              });
            }
          }
        }

        const protocol = request.protocol || "http";
        const host = request.headers.host || "localhost:3001";
        const url = new URL(request.url, `${protocol}://${host}`);
        const headers = fromNodeHeaders(request.headers);

        let body: BodyInit | undefined;
        if (request.method !== "GET" && request.method !== "HEAD") {
          const chunks: Buffer[] = [];
          for await (const chunk of request.raw) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          }
          if (chunks.length > 0) {
            body = Buffer.concat(chunks);
          }
        }

        const webReq = new Request(url.toString(), {
          method: request.method,
          headers,
          body
        });

        const webRes = await auth.handler(webReq);
        reply.status(webRes.status);
        webRes.headers.forEach((value, key) => {
          reply.header(key, value);
        });
        const responseBuffer = Buffer.from(await webRes.arrayBuffer());
        return reply.send(responseBuffer);
      }
    });
  });
}
