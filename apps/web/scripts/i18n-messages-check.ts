import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from "../src/i18n";

type MessageTree = Record<string, unknown>;

export interface MessageIssue {
  kind:
    | "missing-key"
    | "extra-key"
    | "empty-value"
    | "placeholder-mismatch"
    | "undefined-key";
  locale: string;
  key: string;
  detail?: string;
}

const PLACEHOLDER_RE = /\{[a-zA-Z_][\w]*\}/g;
const STATIC_MESSAGE_KEY_RE = /\bt\(\s*["']([a-zA-Z0-9_.]+)["']/g;

function flattenMessages(node: MessageTree, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [part, value] of Object.entries(node)) {
    const key = prefix ? `${prefix}.${part}` : part;
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      Object.assign(out, flattenMessages(value as MessageTree, key));
      continue;
    }
    if (typeof value === "string") {
      out[key] = value;
    }
  }
  return out;
}

function placeholders(value: string): string[] {
  return [...value.matchAll(PLACEHOLDER_RE)].map((match) => match[0]).sort();
}

function loadLocaleMessages(messagesDir: string, locale: string): Record<string, string> {
  const raw = readFileSync(join(messagesDir, `${locale}.json`), "utf8");
  return flattenMessages(JSON.parse(raw) as MessageTree);
}

function listSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    const stat = statSync(path);
    if (stat.isDirectory()) {
      out.push(...listSourceFiles(path));
      continue;
    }
    if (/\.(tsx?|jsx?)$/.test(entry) && !entry.endsWith(".test.ts")) {
      out.push(path);
    }
  }
  return out;
}

export function collectUsedMessageKeys(srcDir: string): string[] {
  const keys = new Set<string>();
  for (const file of listSourceFiles(srcDir)) {
    const content = readFileSync(file, "utf8");
    for (const match of content.matchAll(STATIC_MESSAGE_KEY_RE)) {
      keys.add(match[1]);
    }
  }
  return [...keys].sort();
}

export function checkMessageFiles(options: {
  messagesDir: string;
  sourceLocale?: string;
  locales?: readonly string[];
  srcDir?: string;
}): MessageIssue[] {
  const sourceLocale = options.sourceLocale ?? DEFAULT_LOCALE;
  const locales = options.locales ?? SUPPORTED_LOCALES;
  const source = loadLocaleMessages(options.messagesDir, sourceLocale);
  const sourceKeys = Object.keys(source).sort();
  const issues: MessageIssue[] = [];

  for (const key of sourceKeys) {
    if (source[key].trim() === "") {
      issues.push({ kind: "empty-value", locale: sourceLocale, key });
    }
  }

  for (const locale of locales) {
    if (locale === sourceLocale) continue;

    const target = loadLocaleMessages(options.messagesDir, locale);
    const targetKeys = new Set(Object.keys(target));

    for (const key of sourceKeys) {
      if (!targetKeys.has(key)) {
        issues.push({ kind: "missing-key", locale, key });
        continue;
      }
      if (target[key].trim() === "") {
        issues.push({ kind: "empty-value", locale, key });
      }
      const sourcePlaceholders = placeholders(source[key]);
      const targetPlaceholders = placeholders(target[key]);
      if (sourcePlaceholders.join("|") !== targetPlaceholders.join("|")) {
        issues.push({
          kind: "placeholder-mismatch",
          locale,
          key,
          detail: `source ${sourcePlaceholders.join(", ") || "(none)"} vs ${locale} ${targetPlaceholders.join(", ") || "(none)"}`
        });
      }
    }

    for (const key of Object.keys(target).sort()) {
      if (!Object.hasOwn(source, key)) {
        issues.push({ kind: "extra-key", locale, key });
      }
    }
  }

  if (options.srcDir) {
    for (const key of collectUsedMessageKeys(options.srcDir)) {
      if (!Object.hasOwn(source, key)) {
        issues.push({
          kind: "undefined-key",
          locale: sourceLocale,
          key,
          detail: "used in frontend source"
        });
      }
    }
  }

  return issues;
}

export function formatMessageIssues(issues: MessageIssue[]): string {
  return issues
    .map((issue) => {
      const detail = issue.detail ? ` (${issue.detail})` : "";
      return `${issue.kind} [${issue.locale}] ${issue.key}${detail}`;
    })
    .join("\n");
}

const scriptDir = dirname(fileURLToPath(import.meta.url));
const defaultMessagesDir = join(scriptDir, "../messages");
const defaultSrcDir = join(scriptDir, "../src");

export function runMessageCheck(
  messagesDir = defaultMessagesDir,
  srcDir = defaultSrcDir
): number {
  const issues = checkMessageFiles({ messagesDir, srcDir });
  if (issues.length === 0) {
    console.log("i18n: messages OK");
    return 0;
  }
  console.error(formatMessageIssues(issues));
  return 1;
}
