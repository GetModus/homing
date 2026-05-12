import { appendFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { sha256Text, shortHash } from "./hash.ts";
import { readJsonl } from "./io.ts";
import { listMemoryNotes } from "./homing.ts";
import type { ModusPaths } from "./paths.ts";
import { utcNow, utcSlug, writeJson } from "./receipts.ts";

type SpindleLane = "green" | "yellow" | "red";
type SpindleAction = "auto_promote" | "queue_review" | "lock" | "duplicate_skip";
type SpindleSourceBoundary = "codex-prompt" | "continuity" | "field";

type SourceRecord = Record<string, unknown>;
type ClassifyContext = {
  previousCodexPrompt?: SourceRecord | undefined;
};

export type SpindleCandidate = {
  candidate_id: string;
  policy_id: string;
  lane: SpindleLane;
  action: SpindleAction;
  source_boundary: SpindleSourceBoundary;
  source_ref: string;
  title: string;
  summary: string;
  reason: string;
  trigger: string;
  content_sha256: string;
  source_record: SourceRecord;
};

export type SpindleReviewDecision = "approve" | "reject" | "defer";

const POLICY_001 = "homing-policy-001-explicit-general-memory";

const EXPLICIT_TRIGGERS: Array<{ label: string; pattern: RegExp }> = [
  { label: "save this to homing", pattern: /\bsave this to homing\b/i },
  { label: "save to homing", pattern: /^(?:please\s+)?save to homing\b/i },
  { label: "canonize this", pattern: /\bcanonize this\b/i },
  { label: "make this canon", pattern: /\bmake this canon\b/i },
  { label: "this is permanent", pattern: /\bthis is permanent\b/i },
  { label: "remember this", pattern: /\bremember this\b/i },
  { label: "remember that", pattern: /\bremember that\b/i },
  { label: "keep in mind", pattern: /\bkeep in mind\b/i },
  { label: "from now on", pattern: /\bfrom now on\b/i },
  { label: "from here on out", pattern: /\bfrom here on out\b/i },
];

const TEMPORARY_PATTERNS = [
  /\bremind me\b/i,
  /\btomorrow\b/i,
  /\btoday\b/i,
  /\btonight\b/i,
  /\bnext week\b/i,
  /\bfix\b/i,
  /\btodo\b/i,
  /\btask\b/i,
  /\bdeadline\b/i,
];

function stringValue(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function compact(value: string, limit: number): string {
  const cleaned = value.replace(/\s+/g, " ").trim();
  return cleaned.length <= limit ? cleaned : `${cleaned.slice(0, limit - 3)}...`;
}

function sourceId(record: SourceRecord, fallback: string): string {
  return (
    stringValue(record.interaction_id) ||
    stringValue(record.continuity_item_id) ||
    stringValue(record.entry_id) ||
    stringValue(record.candidate_id) ||
    fallback
  );
}

function sourceText(record: SourceRecord): string {
  return (
    stringValue(record.prompt_excerpt) ||
    stringValue(record.excerpt) ||
    stringValue(record.summary) ||
    stringValue(record.title) ||
    ""
  );
}

function sourceTitle(record: SourceRecord, fallback: string): string {
  return stringValue(record.title) || compact(sourceText(record), 80) || fallback;
}

function isInternalCodexPrompt(record: SourceRecord): boolean {
  const text = sourceText(record);
  return (
    text.startsWith("Automation:") ||
    text.includes("Generate a concise UI title") ||
    text.includes("You are a helpful assistant. You will be presented")
  );
}

function isTemporary(text: string): boolean {
  return TEMPORARY_PATTERNS.some((pattern) => pattern.test(text));
}

function explicitTrigger(text: string): string | undefined {
  if (/\?$/.test(text.trim()) && /\b(save|remember|canon|homing)\b/i.test(text)) {
    return undefined;
  }
  return EXPLICIT_TRIGGERS.find((trigger) => trigger.pattern.test(text))?.label;
}

function extractMemoryStatement(text: string, trigger?: string): string {
  const cleaned = compact(text, 900);
  if (!trigger) {
    return cleaned;
  }
  const index = cleaned.toLowerCase().indexOf(trigger);
  if (index === -1) {
    return cleaned;
  }
  const after = cleaned.slice(index + trigger.length).replace(/^[:.\s,-]+/, "").trim();
  if (/^or\b/i.test(after)) {
    return cleaned;
  }
  return after.length >= 8 ? after : cleaned;
}

function isVagueRememberReference(text: string, trigger?: string): boolean {
  if (!trigger || !/^(remember that|remember this|save this to homing|canonize this|make this canon)$/i.test(trigger)) {
    return false;
  }
  const normalized = text
    .toLowerCase()
    .replace(/[.!?]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return /^(please\s+)?(remember that|remember this|save this to homing|canonize this|make this canon)(\s+(stuff|this|that|it|for me|please))?$/.test(
    normalized,
  );
}

function candidateId(boundary: SpindleSourceBoundary, ref: string, summary: string): string {
  return `spindle:${shortHash(`${POLICY_001}:${boundary}:${ref}:${summary}`)}`;
}

function existingCandidateIds(paths: ModusPaths): Set<string> {
  const queuePath = `${paths.root}/homing/staging/spindle-candidates.jsonl`;
  const eventPath = `${paths.root}/homing/staging/spindle-events.jsonl`;
  return new Set(
    [...readJsonl<Record<string, unknown>>(queuePath), ...readJsonl<Record<string, unknown>>(eventPath)]
      .map((row) => stringValue(row.candidate_id))
      .filter(Boolean),
  );
}

function existingCanonTexts(paths: ModusPaths): Set<string> {
  return new Set(listMemoryNotes(paths.homingCanon).map((note) => `${note.title}\n${note.summary}`.toLowerCase()));
}

function classifyRecord(
  boundary: SpindleSourceBoundary,
  record: SourceRecord,
  fallback: string,
  canonTexts: Set<string>,
  context: ClassifyContext = {},
): SpindleCandidate {
  const text = sourceText(record);
  const ref = sourceId(record, fallback);
  const trigger = explicitTrigger(text);
  const vagueReference = isVagueRememberReference(text, trigger);
  const resolvedSource = boundary === "codex-prompt" && vagueReference ? context.previousCodexPrompt : undefined;
  const resolvedText = resolvedSource ? sourceText(resolvedSource) : "";
  const statement = resolvedText ? compact(resolvedText, 900) : extractMemoryStatement(text, trigger);
  const title = trigger ? `General memory: ${compact(statement, 72)}` : sourceTitle(record, "Homing candidate");
  const summary = trigger
    ? `The General explicitly asked us to remember: ${statement}`
    : compact(text, 900);
  const id = candidateId(boundary, ref, summary);
  const contentHash = sha256Text(`${title}\n${summary}`);
  const duplicate = canonTexts.has(`${title}\n${summary}`.toLowerCase());

  if (duplicate) {
    return {
      candidate_id: id,
      policy_id: POLICY_001,
      lane: "red",
      action: "duplicate_skip",
      source_boundary: boundary,
      source_ref: ref,
      title,
      summary,
      reason: "Equivalent canonical memory already appears to exist.",
      trigger: trigger ?? "",
      content_sha256: contentHash,
      source_record: record,
    };
  }

  if (boundary === "codex-prompt" && isInternalCodexPrompt(record)) {
    return {
      candidate_id: id,
      policy_id: POLICY_001,
      lane: "red",
      action: "lock",
      source_boundary: boundary,
      source_ref: ref,
      title,
      summary,
      reason: "Internal Codex app prompt; never canonical memory.",
      trigger: trigger ?? "",
      content_sha256: contentHash,
      source_record: record,
    };
  }

  if (trigger && isTemporary(text)) {
    return {
      candidate_id: id,
      policy_id: POLICY_001,
      lane: "yellow",
      action: "queue_review",
      source_boundary: boundary,
      source_ref: ref,
      title,
      summary,
      reason: "Explicit memory language appears mixed with temporary task language.",
      trigger: trigger ?? "",
      content_sha256: contentHash,
      source_record: record,
    };
  }

  if (trigger && vagueReference && !resolvedText) {
    return {
      candidate_id: id,
      policy_id: POLICY_001,
      lane: "yellow",
      action: "queue_review",
      source_boundary: boundary,
      source_ref: ref,
      title,
      summary,
      reason: "Explicit remember-that language depends on prior context that was not available to the spindle.",
      trigger: trigger ?? "",
      content_sha256: contentHash,
      source_record: record,
    };
  }

  if (trigger && isTemporary(resolvedText || text)) {
    return {
      candidate_id: id,
      policy_id: POLICY_001,
      lane: "yellow",
      action: "queue_review",
      source_boundary: boundary,
      source_ref: ref,
      title,
      summary,
      reason: "Explicit memory language appears mixed with temporary task language.",
      trigger: trigger ?? "",
      content_sha256: contentHash,
      source_record: resolvedSource ? { ...record, resolved_memory_source_ref: sourceId(resolvedSource, "codex-prompt") } : record,
    };
  }

  if (boundary === "codex-prompt" && trigger) {
    return {
      candidate_id: id,
      policy_id: POLICY_001,
      lane: "green",
      action: "auto_promote",
      source_boundary: boundary,
      source_ref: ref,
      title,
      summary,
      reason: resolvedText
        ? "Policy 001 resolved a vague remember-that command to the previous Codex prompt in the same session."
        : "Policy 001 permits direct General memory commands from Codex prompts.",
      trigger: trigger ?? "",
      content_sha256: contentHash,
      source_record: resolvedSource ? { ...record, resolved_memory_source_ref: sourceId(resolvedSource, "codex-prompt") } : record,
    };
  }

  return {
    candidate_id: id,
    policy_id: POLICY_001,
    lane: trigger ? "yellow" : "red",
    action: trigger ? "queue_review" : "lock",
    source_boundary: boundary,
    source_ref: ref,
    title,
    summary,
    reason: trigger
      ? "Explicit memory language from a non-Codex-prompt lane requires review in v1."
      : "No explicit durable-memory trigger.",
    trigger: trigger ?? "",
    content_sha256: contentHash,
    source_record: record,
  };
}

function recentRecords(path: string, limit: number): SourceRecord[] {
  return readJsonl<SourceRecord>(path).slice(-Math.max(limit, 1)).reverse();
}

function collectCandidates(paths: ModusPaths, limit: number): SpindleCandidate[] {
  const canonTexts = existingCanonTexts(paths);
  const records: Array<{ boundary: SpindleSourceBoundary; record: SourceRecord; fallback: string }> = [];
  const codexPromptPath = `${paths.root}/staging/runtime-evidence/codex_user_prompts.jsonl`;
  const codexPromptRecords = readJsonl<SourceRecord>(codexPromptPath).slice(-Math.max(limit, 1));
  const previousCodexByRef = new Map<string, SourceRecord>();
  const previousBySession = new Map<string, SourceRecord>();
  for (const record of codexPromptRecords) {
    const ref = sourceId(record, "codex-prompt");
    const session = stringValue(record.session_id) || stringValue(record.session_key);
    const previous = previousBySession.get(session);
    if (previous) {
      previousCodexByRef.set(ref, previous);
    }
    if (session && !isInternalCodexPrompt(record)) {
      previousBySession.set(session, record);
    }
  }
  for (const record of [...codexPromptRecords].reverse()) {
    records.push({ boundary: "codex-prompt", record, fallback: "codex-prompt" });
  }
  for (const record of recentRecords(paths.continuityIndex, limit)) {
    records.push({ boundary: "continuity", record, fallback: "continuity" });
  }
  for (const record of recentRecords(paths.fieldJournalIndex, limit)) {
    records.push({ boundary: "field", record, fallback: "field" });
  }
  const seen = new Set<string>();
  const candidates: SpindleCandidate[] = [];
  for (const item of records) {
    const ref = sourceId(item.record, item.fallback);
    const candidate = classifyRecord(item.boundary, item.record, item.fallback, canonTexts, {
      previousCodexPrompt: item.boundary === "codex-prompt" ? previousCodexByRef.get(ref) : undefined,
    });
    if (candidate.reason === "No explicit durable-memory trigger.") {
      continue;
    }
    if (seen.has(candidate.candidate_id)) {
      continue;
    }
    seen.add(candidate.candidate_id);
    candidates.push(candidate);
  }
  return candidates;
}

function frontmatter(fields: Record<string, string>): string {
  return `---\n${Object.entries(fields)
    .map(([key, value]) => `${key}: ${JSON.stringify(value)}`)
    .join("\n")}\n---\n`;
}

function materializeCanon(paths: ModusPaths, candidate: SpindleCandidate, createdAt: string) {
  const canonDir = `${paths.homingCanon}/spindle_policy_001`;
  const canonPath = `${canonDir}/${candidate.content_sha256}.md`;
  const body = `${frontmatter({
    canonical: "true",
    kind: "memory_note",
    promotion_key: candidate.content_sha256,
    source_system: "homing_spindle",
    source_boundary: candidate.source_boundary,
    source_ref: candidate.source_ref,
    policy_id: candidate.policy_id,
    reviewed_at: createdAt,
    reviewed_by: "homing-spindle",
    decision_reason: candidate.reason,
    content_sha256: candidate.content_sha256,
  })}
# ${candidate.title}

## Summary

${candidate.summary}

## Provenance

- Source boundary: \`${candidate.source_boundary}\`
- Source ref: \`${candidate.source_ref}\`
- Policy: \`${candidate.policy_id}\`
- Trigger: \`${candidate.trigger ?? ""}\`
- Decision reason: ${candidate.reason}
`;
  if (!existsSync(canonPath)) {
    mkdirSync(canonDir, { recursive: true });
    writeFileSync(canonPath, body, "utf8");
  }
  return canonPath;
}

export function listHomingSpindleCandidates(paths: ModusPaths, input: { limit: number }) {
  const queuePath = `${paths.root}/homing/staging/spindle-candidates.jsonl`;
  const events = readJsonl<Record<string, unknown>>(`${paths.root}/homing/staging/spindle-events.jsonl`);
  const decided = new Set(events.map((event) => stringValue(event.candidate_id)).filter(Boolean));
  const candidates = readJsonl<SpindleCandidate & { queued_at?: string }>(queuePath)
    .filter((candidate) => !decided.has(candidate.candidate_id))
    .slice(-Math.max(input.limit, 1))
    .reverse();
  return {
    queue_path: queuePath,
    count: candidates.length,
    candidates: candidates.map((candidate) => ({
      candidate_id: candidate.candidate_id,
      lane: candidate.lane,
      action: candidate.action,
      source_boundary: candidate.source_boundary,
      source_ref: candidate.source_ref,
      title: candidate.title,
      summary: candidate.summary,
      reason: candidate.reason,
      trigger: candidate.trigger,
      queued_at: candidate.queued_at ?? "",
    })),
    homing_writes: false,
  };
}

export function decideHomingSpindleCandidate(
  paths: ModusPaths,
  input: { candidateId: string; decision: SpindleReviewDecision; reason: string; apply: boolean },
) {
  const createdAt = utcNow();
  const queuePath = `${paths.root}/homing/staging/spindle-candidates.jsonl`;
  const eventPath = `${paths.root}/homing/staging/spindle-events.jsonl`;
  const receiptPath = `${paths.runtimeReceipts}/ts-homing-spindle-decisions/${utcSlug()}-${input.candidateId}.json`;
  const candidate = readJsonl<SpindleCandidate>(queuePath).find((row) => row.candidate_id === input.candidateId);
  const canonPath =
    candidate && input.decision === "approve"
      ? input.apply
        ? materializeCanon(paths, candidate, createdAt)
        : `${paths.homingCanon}/spindle_policy_001/${candidate.content_sha256}.md`
      : "";
  const row = {
    candidate_id: input.candidateId,
    decided_at: createdAt,
    decision: input.decision,
    reason: input.reason,
    candidate: candidate ?? null,
    canon_path: canonPath,
    homing_writes: input.apply && input.decision === "approve" && Boolean(candidate),
  };
  if (input.apply) {
    mkdirSync(dirname(eventPath), { recursive: true });
    appendFileSync(eventPath, `${JSON.stringify(row)}\n`, "utf8");
  }
  const receipt = {
    created_at: createdAt,
    mode: input.apply ? "apply" : "dry_run",
    applied: input.apply,
    found: Boolean(candidate),
    queue_path: queuePath,
    event_path: eventPath,
    receipt_path: receiptPath,
    homing_writes: row.homing_writes,
    row,
  };
  writeJson(receiptPath, receipt);
  return receipt;
}

export function runHomingSpindle(paths: ModusPaths, input: { limit: number; apply: boolean }) {
  const createdAt = utcNow();
  const allCandidates = collectCandidates(paths, input.limit);
  const alreadyHandled = existingCandidateIds(paths);
  const candidates = allCandidates.filter((candidate) => !alreadyHandled.has(candidate.candidate_id));
  const queuePath = `${paths.root}/homing/staging/spindle-candidates.jsonl`;
  const eventPath = `${paths.root}/homing/staging/spindle-events.jsonl`;
  const receiptPath = `${paths.runtimeReceipts}/ts-homing-spindle/${utcSlug()}-spindle.json`;
  const promoted: Array<SpindleCandidate & { canon_path: string }> = [];
  const queued: SpindleCandidate[] = [];
  const locked: SpindleCandidate[] = [];

  if (input.apply) {
    mkdirSync(dirname(queuePath), { recursive: true });
    mkdirSync(dirname(eventPath), { recursive: true });
  }

  for (const candidate of candidates) {
    if (candidate.action === "auto_promote") {
      const canonPath = input.apply ? materializeCanon(paths, candidate, createdAt) : `${paths.homingCanon}/spindle_policy_001/${candidate.content_sha256}.md`;
      promoted.push({ ...candidate, canon_path: canonPath });
      if (input.apply) {
        appendFileSync(eventPath, `${JSON.stringify({ ...candidate, decided_at: createdAt, canon_path: canonPath })}\n`, "utf8");
      }
      continue;
    }
    if (candidate.action === "queue_review") {
      queued.push(candidate);
      if (input.apply) {
        appendFileSync(queuePath, `${JSON.stringify({ ...candidate, queued_at: createdAt })}\n`, "utf8");
      }
      continue;
    }
    locked.push(candidate);
    if (input.apply) {
      appendFileSync(eventPath, `${JSON.stringify({ ...candidate, decided_at: createdAt })}\n`, "utf8");
    }
  }

  const receipt = {
    created_at: createdAt,
    mode: input.apply ? "apply" : "dry_run",
    applied: input.apply,
    policy_id: POLICY_001,
    scanned_count: allCandidates.length,
    new_candidate_count: candidates.length,
    promoted_count: promoted.length,
    queued_count: queued.length,
    locked_count: locked.length,
    homing_writes: input.apply && promoted.length > 0,
    queue_path: queuePath,
    event_path: eventPath,
    receipt_path: receiptPath,
    promoted,
    queued,
    locked,
  };
  writeJson(receiptPath, receipt);
  return receipt;
}
