import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

function extractHeadingLevels(markdown: string): string[] {
  return markdown
    .split(/\r?\n/)
    .filter((line) => /^#{1,3}\s+/.test(line))
    .map((line) => {
      const match = line.match(/^(#{1,3})\s+(.*)$/);
      if (!match?.[1]) return "";
      const numMatch = (match[2] ?? "").match(/^(\d+(?:\.\d+)?|F\d+)\b/);
      return `${match[1]}:${numMatch?.[1] ?? "text"}`;
    });
}

export function checkDocParity(rootDir: string): { ok: boolean; errors: string[] } {
  const pairs: Array<[string, string]> = [
    ["docs/Design.md", "docs/Design.zh-CN.md"],
    ["docs/Architecture.md", "docs/Architecture.zh-CN.md"]
  ];

  const errors: string[] = [];
  for (const [enFile, zhFile] of pairs) {
    const enPath = path.join(rootDir, enFile);
    const zhPath = path.join(rootDir, zhFile);
    if (!fs.existsSync(enPath) || !fs.existsSync(zhPath)) {
      errors.push(`Missing doc pair: ${enFile} / ${zhFile}`);
      continue;
    }
    const enLevels = extractHeadingLevels(fs.readFileSync(enPath, "utf8"));
    const zhLevels = extractHeadingLevels(fs.readFileSync(zhPath, "utf8"));
    if (enLevels.length !== zhLevels.length) {
      errors.push(
        `Heading count mismatch between ${enFile} (${enLevels.length}) and ${zhFile} (${zhLevels.length})`
      );
      continue;
    }
    for (let i = 0; i < enLevels.length; i++) {
      if (enLevels[i] !== zhLevels[i]) {
        errors.push(
          `Heading mismatch at index ${i} between ${enFile} (${enLevels[i]}) and ${zhFile} (${zhLevels[i]})`
        );
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const result = checkDocParity(process.cwd());
  if (!result.ok) {
    for (const err of result.errors) {
      console.error(err);
    }
    process.exit(1);
  }
  console.log("Doc structure parity check passed.");
}
