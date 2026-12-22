import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { processAndStorePhoto, resolveSafePhotoPath } from "./index.js";

describe("packages/images sharp pipeline", () => {
  it("converts image to content-hashed display and thumb WebP files and blocks traversal", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "menu-today-img-"));
    try {
      const pngBuffer = await sharp({
        create: {
          width: 2000,
          height: 1000,
          channels: 3,
          background: { r: 233, g: 75, b: 44 }
        }
      })
        .png()
        .toBuffer();

      const result = await processAndStorePhoto(pngBuffer, tmpDir, "2026");
      expect(result.width).toBe(1600);
      expect(result.height).toBe(800);
      expect(result.webp_path).toMatch(/^2026\/[a-f0-9]{64}\.webp$/);
      expect(result.thumb_path).toMatch(/^2026\/[a-f0-9]{64}_thumb\.webp$/);

      const safe = resolveSafePhotoPath(tmpDir, "2026", `${result.sha256}.webp`);
      expect(safe).not.toBeNull();
      expect(resolveSafePhotoPath(tmpDir, "../etc", "passwd")).toBeNull();
      expect(resolveSafePhotoPath(tmpDir, "2026", "../../secret.webp")).toBeNull();
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
