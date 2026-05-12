import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { formatMarkdownFrontmatter, listFilesRecursive, readMarkdownFrontmatter } from "./io.ts";
import { shortHash } from "./hash.ts";
import type { ModusPaths } from "./paths.ts";
import { utcNow, utcSlug, writeJson } from "./receipts.ts";

type SessionStatus = "active" | "completed";

export type HomingSession = {
  id: string;
  path: string;
  title: string;
  status: SessionStatus;
  startedAt: string;
  updatedAt: string;
  completedAt?: string | undefined;
  project?: string | undefined;
  harness?: string | undefined;
  model?: string | undefined;
  cwd?: string | undefined;
  sessionFile?: string | undefined;
  summary: string;
};

export type StartHomingSessionInput = {
  title?: string | undefined;
  purpose?: string | undefined;
  project?: string | undefined;
  harness?: string | undefined;
  model?: string | undefined;
  cwd?: string | undefined;
  sessionFile?: string | undefined;
  apply: boolean;
};

export type UpdateHomingSessionInput = {
  id: string;
  note: string;
  apply: boolean;
};

export type CompleteHomingSessionInput = {
  id: string;
  summary?: string | undefined;
  outcome?: string | undefined;
  apply: boolean;
};

const FRONTMATTER_ORDER = [
  "canonical",
  "kind",
  "session_id",
  "status",
  "started_at",
  "updated_at",
  "completed_at",
  "title",
  "project",
  "harness",
  "model",
  "cwd",
  "session_file",
];

function sessionsRoot(paths: ModusPaths): string {
  return paths.homingSessions;
}

function monthPath(paths: ModusPaths, at: string): string {
  return `${sessionsRoot(paths)}/${at.slice(0, 4)}/${at.slice(5, 7)}`;
}

function cleanSlug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72);
}

function sessionId(createdAt: string, title: string, input: StartHomingSessionInput): string {
  const basis = `${createdAt}:${title}:${input.cwd ?? ""}:${input.sessionFile ?? ""}:${input.model ?? ""}`;
  return `session:${createdAt.replaceAll(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z")}:${shortHash(basis)}`;
}

function pathForSession(paths: ModusPaths, id: string, title: string, createdAt: string): string {
  const hash = id.split(":").at(-1) ?? shortHash(id);
  const slug = cleanSlug(title) || "session";
  return `${monthPath(paths, createdAt)}/${createdAt.replaceAll(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z")}-${slug}-${hash}.md`;
}

function frontmatter(input: Record<string, string | undefined>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(input)) {
    if (value !== undefined) {
      result[key] = value;
    }
  }
  return result;
}

function bodyForSession(input: { title: string; purpose: string; createdAt: string }): string {
  return `# ${input.title}

## Purpose

${input.purpose || "Session opened. Purpose to be refined as work begins."}

## Current State

- ${input.createdAt}: Session opened.

## Updates

- ${input.createdAt}: Homing session log initialized.

## Completion

Pending.
`;
}

function writeMarkdown(path: string, fm: Record<string, string>, body: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `---\n${formatMarkdownFrontmatter(fm, FRONTMATTER_ORDER)}\n---\n\n${body}`, "utf8");
}

function findSessionPath(paths: ModusPaths, id: string): string | undefined {
  const root = sessionsRoot(paths);
  if (!existsSync(root)) {
    return undefined;
  }
  return listFilesRecursive(root, ".md").find((path) => {
    const { frontmatter } = readMarkdownFrontmatter(path);
    if (frontmatter.kind !== "session_log") {
      return false;
    }
    return frontmatter.session_id === id || basename(path, ".md").startsWith(id) || path.includes(id);
  });
}

function readSession(paths: ModusPaths, id: string): { path: string; frontmatter: Record<string, string>; body: string } | undefined {
  const path = findSessionPath(paths, id);
  if (!path) {
    return undefined;
  }
  return { path, ...readMarkdownFrontmatter(path) };
}

function insertBeforeCompletion(body: string, line: string): string {
  const marker = "\n## Completion\n";
  const index = body.indexOf(marker);
  if (index === -1) {
    return `${body.trimEnd()}\n\n## Updates\n\n${line}\n`;
  }
  return `${body.slice(0, index).trimEnd()}\n${line}\n${body.slice(index)}`;
}

function replaceCompletion(body: string, completion: string): string {
  const marker = "\n## Completion\n";
  const index = body.indexOf(marker);
  if (index === -1) {
    return `${body.trimEnd()}\n\n## Completion\n\n${completion}\n`;
  }
  return `${body.slice(0, index)}${marker}\n${completion}\n`;
}

function sessionFromPath(path: string): HomingSession {
  const { frontmatter: fm, body } = readMarkdownFrontmatter(path);
  const summaryMatch = body.match(/## Completion\s+([\s\S]*?)$/);
  const summary = summaryMatch?.[1]?.trim().replace(/\s+/g, " ") || "No completion summary yet.";
  return {
    id: fm.session_id ?? basename(path, ".md"),
    path,
    title: fm.title ?? "Untitled session",
    status: fm.status === "completed" ? "completed" : "active",
    startedAt: fm.started_at ?? "",
    updatedAt: fm.updated_at ?? "",
    completedAt: fm.completed_at,
    project: fm.project,
    harness: fm.harness,
    model: fm.model,
    cwd: fm.cwd,
    sessionFile: fm.session_file,
    summary,
  };
}

export function startHomingSession(paths: ModusPaths, input: StartHomingSessionInput) {
  const createdAt = utcNow();
  const title = input.title?.trim() || `MODUS session ${createdAt}`;
  const id = sessionId(createdAt, title, input);
  const path = pathForSession(paths, id, title, createdAt);
  const receiptPath = `${paths.runtimeReceipts}/homing-sessions/${utcSlug()}-${id.replaceAll(":", "-")}.json`;
  const fm = frontmatter({
    canonical: "true",
    kind: "session_log",
    session_id: id,
    status: "active",
    started_at: createdAt,
    updated_at: createdAt,
    title,
    project: input.project,
    harness: input.harness,
    model: input.model,
    cwd: input.cwd,
    session_file: input.sessionFile,
  });
  if (input.apply) {
    writeMarkdown(path, fm, bodyForSession({ title, purpose: input.purpose ?? "", createdAt }));
  }
  const receipt = {
    created_at: createdAt,
    mode: input.apply ? "apply" : "dry_run",
    applied: input.apply,
    action: "start_homing_session",
    session_id: id,
    session_path: path,
    receipt_path: receiptPath,
    homing_writes: input.apply,
  };
  writeJson(receiptPath, receipt);
  return receipt;
}

export function updateHomingSession(paths: ModusPaths, input: UpdateHomingSessionInput) {
  const updatedAt = utcNow();
  const session = readSession(paths, input.id);
  const receiptPath = `${paths.runtimeReceipts}/homing-sessions/${utcSlug()}-${input.id.replaceAll(":", "-")}-update.json`;
  if (!session) {
    const receipt = {
      created_at: updatedAt,
      mode: input.apply ? "apply" : "dry_run",
      applied: false,
      action: "update_homing_session",
      found: false,
      session_id: input.id,
      receipt_path: receiptPath,
      homing_writes: false,
    };
    writeJson(receiptPath, receipt);
    return receipt;
  }
  const fm = { ...session.frontmatter, updated_at: updatedAt };
  const body = insertBeforeCompletion(session.body, `- ${updatedAt}: ${input.note.trim()}`);
  if (input.apply) {
    writeMarkdown(session.path, fm, body);
  }
  const receipt = {
    created_at: updatedAt,
    mode: input.apply ? "apply" : "dry_run",
    applied: input.apply,
    action: "update_homing_session",
    found: true,
    session_id: input.id,
    session_path: session.path,
    receipt_path: receiptPath,
    homing_writes: input.apply,
  };
  writeJson(receiptPath, receipt);
  return receipt;
}

export function completeHomingSession(paths: ModusPaths, input: CompleteHomingSessionInput) {
  const completedAt = utcNow();
  const session = readSession(paths, input.id);
  const receiptPath = `${paths.runtimeReceipts}/homing-sessions/${utcSlug()}-${input.id.replaceAll(":", "-")}-complete.json`;
  if (!session) {
    const receipt = {
      created_at: completedAt,
      mode: input.apply ? "apply" : "dry_run",
      applied: false,
      action: "complete_homing_session",
      found: false,
      session_id: input.id,
      receipt_path: receiptPath,
      homing_writes: false,
    };
    writeJson(receiptPath, receipt);
    return receipt;
  }
  const fm = { ...session.frontmatter, status: "completed", updated_at: completedAt, completed_at: completedAt };
  const completion = [
    input.summary?.trim() || "Session completed.",
    input.outcome?.trim() ? `\nOutcome: ${input.outcome.trim()}` : "",
  ].join("");
  const body = replaceCompletion(insertBeforeCompletion(session.body, `- ${completedAt}: Session marked completed.`), completion);
  if (input.apply) {
    writeMarkdown(session.path, fm, body);
  }
  const receipt = {
    created_at: completedAt,
    mode: input.apply ? "apply" : "dry_run",
    applied: input.apply,
    action: "complete_homing_session",
    found: true,
    session_id: input.id,
    session_path: session.path,
    receipt_path: receiptPath,
    homing_writes: input.apply,
  };
  writeJson(receiptPath, receipt);
  return receipt;
}

export function listHomingSessions(paths: ModusPaths, input: { status?: string | undefined; limit: number }) {
  const root = sessionsRoot(paths);
  const rows = existsSync(root)
    ? listFilesRecursive(root, ".md")
        .filter((path) => readMarkdownFrontmatter(path).frontmatter.kind === "session_log")
        .map(sessionFromPath)
    : [];
  const filtered = input.status ? rows.filter((row) => row.status === input.status) : rows;
  return {
    rows: filtered.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, input.limit),
    homing_writes: false,
  };
}

export function showHomingSession(paths: ModusPaths, id: string) {
  const path = findSessionPath(paths, id);
  if (!path) {
    return { found: false, id, homing_writes: false };
  }
  return {
    found: true,
    session: sessionFromPath(path),
    body: readFileSync(path, "utf8"),
    homing_writes: false,
  };
}
