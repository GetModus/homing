import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export function utcNow(): string {
  return new Date().toISOString();
}

export function utcSlug(): string {
  return utcNow().replaceAll(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

export function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}
