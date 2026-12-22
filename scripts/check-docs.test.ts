import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkDocParity } from "./check-docs.js";

async function writeDocPair(
  root: string,
  en: string,
  zh: string,
  prefix = "Design"
): Promise<void> {
  const docsDir = path.join(root, "docs");
  await fs.mkdir(docsDir, { recursive: true });
  await fs.writeFile(path.join(docsDir, `${prefix}.md`), en);
  await fs.writeFile(path.join(docsDir, `${prefix}.zh-CN.md`), zh);
}

describe("checkDocParity", () => {
  it("passes on the repository's normative doc pairs", async () => {
    const result = checkDocParity(process.cwd());
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it("accepts synthetic pairs with matching section structure", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "menu-today-docs-"));
    await writeDocPair(root, "# 1. Goals\n## 1.1 Detail\n", "# 1. 目标\n## 1.1 细节\n");
    await writeDocPair(root, "# 1. Shape\n", "# 1. 形态\n", "Architecture");
    try {
      const result = checkDocParity(root);
      expect(result.ok).toBe(true);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it("fails when a translated doc drifts structurally or a pair is missing", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "menu-today-docs-"));
    await writeDocPair(root, "# 1. Goals\n## 1.1 Detail\n", "# 1. 目标\n");
    await writeDocPair(root, "# 1. Shape\n", "# 1. 形态\n", "Architecture");
    try {
      const drifted = checkDocParity(root);
      expect(drifted.ok).toBe(false);
      expect(drifted.errors.join("\n")).toContain("Heading count mismatch");

      await fs.rm(path.join(root, "docs", "Design.zh-CN.md"));
      const missing = checkDocParity(root);
      expect(missing.ok).toBe(false);
      expect(missing.errors.join("\n")).toContain("Missing doc pair");
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});
