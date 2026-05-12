import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export type MarkdownFrontmatter = Record<string, string>;

export function listFilesRecursive(root: string, extension?: string): string[] {
  const results: string[] = [];
  for (const name of readdirSync(root)) {
    const path = join(root, name);
    const stat = statSync(path);
    if (stat.isDirectory()) {
      results.push(...listFilesRecursive(path, extension));
    } else if (!extension || path.endsWith(extension)) {
      results.push(path);
    }
  }
  return results.sort();
}

export function readJsonl<T extends Record<string, unknown>>(path: string): T[] {
  if (!existsSync(path)) {
    return [];
  }
  const text = readFileSync(path, "utf8");
  return text
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line, index) => {
      try {
        return JSON.parse(line) as T;
      } catch (error) {
        throw new Error(`Invalid JSONL at ${path}:${index + 1}: ${(error as Error).message}`);
      }
    });
}

export function appendJsonl(path: string, row: Record<string, unknown>): void {
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${JSON.stringify(row)}\n`, "utf8");
}

export function writeJsonl(path: string, rows: readonly Record<string, unknown>[]): void {
  mkdirSync(dirname(path), { recursive: true });
  const text = rows.map((row) => JSON.stringify(row)).join("\n");
  writeFileSync(path, text.length > 0 ? `${text}\n` : "", "utf8");
}

export function idSetFromJsonl(path: string, key: string): Set<string> {
  return new Set(
    readJsonl<Record<string, unknown>>(path)
      .map((row) => row[key])
      .filter((value): value is string => typeof value === "string"),
  );
}

export function parseMarkdownFrontmatter(text: string): { frontmatter: MarkdownFrontmatter; body: string } {
  if (!text.startsWith("---\n")) {
    return { frontmatter: {}, body: text };
  }
  const end = text.indexOf("\n---\n", 4);
  if (end === -1) {
    return { frontmatter: {}, body: text };
  }
  const rawFrontmatter = text.slice(4, end);
  const frontmatter: MarkdownFrontmatter = {};
  for (const line of rawFrontmatter.split(/\r?\n/)) {
    const separator = line.indexOf(":");
    if (separator === -1) {
      continue;
    }
    const key = line.slice(0, separator).trim();
    const value = line.slice(separator + 1).trim().replace(/^"|"$/g, "");
    frontmatter[key] = value;
  }
  const body = text.slice(end + 5);
  return { frontmatter, body: body.startsWith("\n") ? body.slice(1) : body };
}

export function readMarkdownFrontmatter(path: string): { frontmatter: MarkdownFrontmatter; body: string } {
  return parseMarkdownFrontmatter(readFileSync(path, "utf8"));
}

export function formatMarkdownFrontmatter(frontmatter: MarkdownFrontmatter, preferredOrder: readonly string[] = []): string {
  const orderedKeys = [
    ...preferredOrder.filter((key) => Object.hasOwn(frontmatter, key)),
    ...Object.keys(frontmatter)
      .filter((key) => !preferredOrder.includes(key))
      .sort(),
  ];
  return orderedKeys.map((key) => `${key}: ${formatFrontmatterValue(frontmatter[key] ?? "")}`).join("\n");
}

export function writeMarkdownWithFrontmatter(
  path: string,
  frontmatter: MarkdownFrontmatter,
  body: string,
  preferredOrder: readonly string[] = [],
): void {
  mkdirSync(dirname(path), { recursive: true });
  const normalizedBody = body.startsWith("\n") ? body.slice(1) : body;
  writeFileSync(path, `---\n${formatMarkdownFrontmatter(frontmatter, preferredOrder)}\n---\n\n${normalizedBody}`, "utf8");
}

function formatFrontmatterValue(value: string): string {
  if (value === "" || /[:#\[\]{},"']/.test(value) || /^\s|\s$/.test(value)) {
    return JSON.stringify(value);
  }
  return value;
}
