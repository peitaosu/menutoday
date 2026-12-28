import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { canonicalFoods, foodAliases, nutritions } from "@menu-today/db";
import { acquireDatabaseLock, restorePortableArchive } from "@menu-today/db/backup";
import { buildApp } from "./app.js";

function extractSessionCookie(setCookieHeader: string | string[] | undefined): string {
  const list = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  return list.map((c) => c.split(";")[0]).join("; ");
}

async function createTempBuiltApp(options?: { rateLimitMax?: number }) {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "menu-today-hardening-"));
  const built = await buildApp({
    dbPath: path.join(tmpDir, "test.db"),
    photosDir: path.join(tmpDir, "photos"),
    rateLimitMax: options?.rateLimitMax ?? 50
  });
  return { tmpDir, ...built };
}

async function signUpMember(
  app: Awaited<ReturnType<typeof buildApp>>["app"],
  email = "alice@home.local",
  name = "Alice"
): Promise<string> {
  const res = await app.inject({
    method: "POST",
    url: "/api/auth/sign-up/email",
    payload: { email, password: "password123", name }
  });
  expect(res.statusCode).toBe(200);
  return extractSessionCookie(res.headers["set-cookie"]);
}

describe("API hardening, foods/pantry/nutrition, photos, assistant/memories, and backup routes", () => {
  it("enforces 429 RATE_LIMITED on capture and auth routes", async () => {
    const { tmpDir, app } = await createTempBuiltApp({ rateLimitMax: 2 });
    try {
      const r1 = await app.inject({
        method: "POST",
        url: "/api/capture/search",
        payload: { query: "番茄" }
      });
      const r2 = await app.inject({
        method: "POST",
        url: "/api/capture/search",
        payload: { query: "番茄" }
      });
      const r3 = await app.inject({
        method: "POST",
        url: "/api/capture/search",
        payload: { query: "番茄" }
      });
      expect(r1.statusCode).toBe(401);
      expect(r2.statusCode).toBe(401);
      expect(r3.statusCode).toBe(429);
      expect(r3.json().code).toBe("RATE_LIMITED");
    } finally {
      await app.close();
      await fsp.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("enforces AUTH_BOOTSTRAP_TOKEN for remote non-loopback initial sign-up", async () => {
    const prev = process.env.AUTH_BOOTSTRAP_TOKEN;
    process.env.AUTH_BOOTSTRAP_TOKEN = "secret-bootstrap-token";
    const { tmpDir, app } = await createTempBuiltApp();
    try {
      const denied = await app.inject({
        method: "POST",
        url: "/api/auth/sign-up/email",
        remoteAddress: "203.0.113.10",
        payload: { email: "remote@home.local", password: "password123", name: "Remote" }
      });
      expect(denied.statusCode).toBe(401);

      const allowed = await app.inject({
        method: "POST",
        url: "/api/auth/sign-up/email",
        remoteAddress: "203.0.113.10",
        headers: { "x-bootstrap-token": "secret-bootstrap-token" },
        payload: { email: "remote@home.local", password: "password123", name: "Remote" }
      });
      expect(allowed.statusCode).toBe(200);
    } finally {
      if (prev === undefined) delete process.env.AUTH_BOOTSTRAP_TOKEN;
      else process.env.AUTH_BOOTSTRAP_TOKEN = prev;
      await app.close();
      await fsp.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("blocks API startup during restore and releases the database on close", async () => {
    const { tmpDir, app, runtime } = await createTempBuiltApp();
    const { dbPath, photosDir } = runtime;
    try {
      await app.close();
      const lock = acquireDatabaseLock(dbPath, "restore");
      try {
        await expect(buildApp({ dbPath, photosDir })).rejects.toThrow(/Database in use/);
      } finally {
        lock.close();
      }
      await fsp.writeFile(`${dbPath}.restore-pending`, "interrupted");
      await expect(buildApp({ dbPath, photosDir })).rejects.toThrow(/Incomplete restore/);
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("supports photos, foods/aliases/pantry, nutrition estimate, assistant/memories, and export-only backups", async () => {
    const { tmpDir, app, runtime } = await createTempBuiltApp();
    try {
      const now = new Date().toISOString();
      runtime.db
        .insert(nutritions)
        .values({
          id: "cfct:egg",
          name: "鸡蛋",
          source: "CFCT6",
          sourceCode: "08-1-101",
          sourceUrl: "https://example.org/cfct",
          kcal: 139,
          protein: 13.1,
          carbs: 1.1,
          fat: 8.6,
          sodiumMg: 131.5,
          edibleRatio: 0.88,
          rehydrationFactor: 1,
          perPieceG: 50
        })
        .run();
      runtime.db
        .insert(canonicalFoods)
        .values({
          id: "food_egg",
          name: "鸡蛋",
          pagodaGroup: "animal_protein",
          allergenGroups: JSON.stringify(["egg"]),
          nutritionId: "cfct:egg",
          marketAisle: "dairy_egg",
          defaultState: "raw"
        })
        .run();
      runtime.db
        .insert(foodAliases)
        .values({
          alias: "土鸡蛋",
          foodId: "food_egg",
          source: "seed",
          createdAt: now
        })
        .run();

      const cookie = await signUpMember(app);

      const familyRes = await app.inject({
        method: "POST",
        url: "/api/families",
        headers: { cookie },
        payload: { name: "测试家庭" }
      });
      expect(familyRes.statusCode).toBe(201);

      const seedDel = await app.inject({
        method: "DELETE",
        url: "/api/foods/aliases?alias=" + encodeURIComponent("土鸡蛋"),
        headers: { cookie }
      });
      expect(seedDel.statusCode).toBe(400);
      expect(seedDel.json().code).toBe("SEED_ALIAS_PROTECTED");

      const addAlias = await app.inject({
        method: "POST",
        url: "/api/foods/aliases",
        headers: { cookie },
        payload: { alias: "柴鸡蛋", food_id: "food_egg", unit_name: "个", grams_per_unit: 52 }
      });
      expect(addAlias.statusCode).toBe(200);

      const delUserAlias = await app.inject({
        method: "DELETE",
        url: "/api/foods/aliases?alias=" + encodeURIComponent("柴鸡蛋"),
        headers: { cookie }
      });
      expect(delUserAlias.statusCode).toBe(204);

      const addPantry = await app.inject({
        method: "POST",
        url: "/api/pantry",
        headers: { cookie },
        payload: { name: "鸡蛋", food_id: "food_egg", grams: 300 }
      });
      expect(addPantry.statusCode).toBe(201);
      const pantryId = addPantry.json().id as string;

      const updPantry = await app.inject({
        method: "PUT",
        url: `/api/pantry/${pantryId}`,
        headers: { cookie },
        payload: { name: "鸡蛋", food_id: "food_egg", grams: 500 }
      });
      expect(updPantry.statusCode).toBe(200);
      expect(updPantry.json().grams).toBe(500);

      const pngBuf = await sharp({
        create: { width: 32, height: 32, channels: 3, background: { r: 233, g: 75, b: 44 } }
      })
        .png()
        .toBuffer();

      const boundary = "----MenuTodayBoundary123";
      const multipartBody = Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="dish.png"\r\nContent-Type: image/png\r\n\r\n`
        ),
        pngBuf,
        Buffer.from(`\r\n--${boundary}--\r\n`)
      ]);

      const uploadRes = await app.inject({
        method: "POST",
        url: "/api/photos",
        headers: {
          cookie,
          "content-type": `multipart/form-data; boundary=${boundary}`
        },
        payload: multipartBody
      });
      expect(uploadRes.statusCode).toBe(201);
      const photo = uploadRes.json().photos[0];
      expect(photo.webp_path).toMatch(/^\d{4}\/[a-f0-9]{64}\.webp$/);

      const photoGet = await app.inject({
        method: "GET",
        url: `/api/photos/${photo.webp_path}`
      });
      expect(photoGet.statusCode).toBe(200);
      expect(photoGet.headers["cache-control"]).toContain("immutable");

      const badPhoto = await app.inject({
        method: "GET",
        url: "/api/photos/2026/not-a-valid-hash.webp"
      });
      expect(badPhoto.statusCode).toBe(400);

      const recRes = await app.inject({
        method: "POST",
        url: "/api/recipes",
        headers: { cookie },
        payload: {
          name: "水煮蛋",
          dish_role: "meat",
          servings: 2,
          cook_minutes: 10,
          payload: { steps: [{ step_no: 1, instruction: "冷水下锅煮8分钟" }] },
          ingredients: [
            { raw_name: "鸡蛋", raw_amount_text: "2个", raw_unit: "个", grams: 100 },
            { raw_name: "秘制蘸料", raw_amount_text: "适量", raw_unit: "" }
          ],
          photos: [photo]
        }
      });
      expect(recRes.statusCode).toBe(201);
      const recipeId = recRes.json().id as string;

      const estRes = await app.inject({
        method: "GET",
        url: `/api/nutrition/estimate?recipe_id=${recipeId}&servings=2`,
        headers: { cookie }
      });
      expect(estRes.statusCode).toBe(200);
      expect(estRes.json().complete).toBe(false);
      expect(estRes.json().ingredients).toHaveLength(2);
      expect(estRes.json().ingredients[0].status).toBe("resolved");
      expect(estRes.json().ingredients[1].status).toBe("unmatched_food");

      const statusRes = await app.inject({
        method: "GET",
        url: "/api/assistant/status",
        headers: { cookie }
      });
      expect(statusRes.statusCode).toBe(200);
      expect(statusRes.json().llm_configured).toBe(false);

      const chatRes = await app.inject({
        method: "POST",
        url: "/api/assistant/chat",
        headers: { cookie },
        payload: { message: "我们平时不吃香菜，今晚想吃点清淡的" }
      });
      expect(chatRes.statusCode).toBe(503);
      expect(chatRes.json().code).toBe("LLM_NOT_CONFIGURED");

      const memCreate = await app.inject({
        method: "POST",
        url: "/api/memories",
        headers: { cookie },
        payload: {
          request_id: "mem-req-1",
          content: "家里人不吃香菜",
          evidence_quote: "平时不吃香菜"
        }
      });
      expect(memCreate.statusCode).toBe(200);
      const memId = memCreate.json().id as string;

      const memReplay = await app.inject({
        method: "POST",
        url: "/api/memories",
        headers: { cookie },
        payload: {
          request_id: "mem-req-1",
          content: "家里人不吃香菜",
          evidence_quote: "平时不吃香菜"
        }
      });
      expect(memReplay.statusCode).toBe(200);
      expect(memReplay.json().id).toBe(memId);

      const memConflict = await app.inject({
        method: "POST",
        url: "/api/memories",
        headers: { cookie },
        payload: {
          request_id: "mem-req-1",
          content: "不同的内容",
          evidence_quote: "平时不吃香菜"
        }
      });
      expect(memConflict.statusCode).toBe(409);
      expect(memConflict.json().code).toBe("IDEMPOTENCY_CONFLICT");

      const memPatch = await app.inject({
        method: "PATCH",
        url: `/api/memories/${memId}`,
        headers: { cookie },
        payload: { active: false }
      });
      expect(memPatch.statusCode).toBe(200);
      expect(memPatch.json().active).toBe(false);

      const memDel = await app.inject({
        method: "DELETE",
        url: `/api/memories/${memId}`,
        headers: { cookie }
      });
      expect(memDel.statusCode).toBe(204);

      const exportZst = await app.inject({
        method: "POST",
        url: "/api/backup/export?format=tar.zst",
        headers: { cookie }
      });
      expect(exportZst.statusCode).toBe(200);
      expect(exportZst.headers["content-type"]).toBe("application/zstd");
      expect(exportZst.rawPayload.byteLength).toBeGreaterThan(100);

      const exportZip = await app.inject({
        method: "POST",
        url: "/api/backup/export?format=zip",
        headers: { cookie }
      });
      expect(exportZip.statusCode).toBe(200);
      expect(exportZip.headers["content-type"]).toBe("application/zip");
      expect(exportZip.rawPayload[0]).toBe(0x50);
      expect(exportZip.rawPayload[1]).toBe(0x4b);

      const restore = await app.inject({
        method: "POST",
        url: "/api/backup/restore",
        headers: {
          cookie,
          "content-type": "application/octet-stream"
        },
        payload: exportZip.rawPayload
      });
      expect(restore.statusCode).toBe(404);
      expect(app.swagger().paths).not.toHaveProperty("/api/backup/restore");
      const archive = path.join(tmpDir, "export.zip");
      await fsp.writeFile(archive, exportZip.rawPayload);
      await expect(
        restorePortableArchive(archive, runtime.dbPath, runtime.photosDir, path.join(tmpDir, "backups"))
      ).rejects.toThrow(/Stop the API/);
    } finally {
      await app.close();
      await fsp.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
