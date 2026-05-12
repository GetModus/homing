import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decideHomingSpindleCandidate, listHomingSpindleCandidates, runHomingSpindle } from "../src/homing-spindle.ts";
import type { ModusPaths } from "../src/paths.ts";

function tempPaths(root: string): ModusPaths {
  return {
    root,
    homingCanon: join(root, "homing/canon/memory-notes"),
    homingSessions: join(root, "homing/canon/sessions"),
    mainVault: join(root, "main-vault"),
    fieldJournalIndex: join(root, "field-journal/index/entries.jsonl"),
    fieldJournalRawLedger: join(root, "field-journal/ledgers/raw_entries.jsonl"),
    continuityIndex: join(root, "continuity/index/continuity_items.jsonl"),
    continuityLedgers: join(root, "continuity/ledgers"),
    runtimeEvidenceIndex: join(root, "runtime/index/evidence_items.jsonl"),
    runtimeReceipts: join(root, "staging/runtime-evidence"),
    wraithDb: join(root, "wraith/db/wraith.sqlite"),
    runtimeDb: join(root, "runtime/db/runtime.sqlite"),
    evidenceDb: join(root, "runtime/db/evidence-links.sqlite"),
  };
}

function writePrompt(root: string, prompt: string, id: string) {
  const path = join(root, "staging/runtime-evidence/codex_user_prompts.jsonl");
  mkdirSync(join(root, "staging/runtime-evidence"), { recursive: true });
  writeFileSync(
    path,
    `${JSON.stringify({
      timestamp: "2026-04-26T00:00:00Z",
      event: "UserPromptSubmit",
      interaction_id: id,
      session_id: "test",
      session_key: "codex:general:test",
      category: "general",
      target_lane: "continuity",
      cwd: root,
      model: "gpt-test",
      prompt_excerpt: prompt,
      homing_writes: false,
    })}\n`,
    { encoding: "utf8", flag: "a" },
  );
}

test("Spindle dry-run finds explicit General memory without writing Homing", () => {
  const root = mkdtempSync(join(tmpdir(), "modus-next-spindle-"));
  try {
    const paths = tempPaths(root);
    mkdirSync(paths.homingCanon, { recursive: true });
    writePrompt(root, "keep in mind the General prefers soft memory triggers.", "codex:test:1");
    const receipt = runHomingSpindle(paths, { limit: 20, apply: false });
    assert.equal(receipt.applied, false);
    assert.equal(receipt.promoted_count, 1);
    assert.equal(receipt.homing_writes, false);
    assert.equal(existsSync(receipt.promoted[0]?.canon_path ?? ""), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Spindle apply auto-promotes green explicit memory and queues temporary memory", () => {
  const root = mkdtempSync(join(tmpdir(), "modus-next-spindle-"));
  try {
    const paths = tempPaths(root);
    mkdirSync(paths.homingCanon, { recursive: true });
    writePrompt(root, "remember that keep in mind is a preferred Homing trigger.", "codex:test:1");
    writePrompt(root, "remember that tomorrow we need to inspect Omi sync.", "codex:test:2");
    const receipt = runHomingSpindle(paths, { limit: 20, apply: true });
    assert.equal(receipt.applied, true);
    assert.equal(receipt.promoted_count, 1);
    assert.equal(receipt.queued_count, 1);
    assert.equal(receipt.homing_writes, true);
    assert.match(readFileSync(receipt.promoted[0]?.canon_path ?? "", "utf8"), /preferred Homing trigger/);
    assert.match(readFileSync(receipt.queue_path, "utf8"), /temporary task language/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Spindle resolves vague remember-that commands to previous prompt in session", () => {
  const root = mkdtempSync(join(tmpdir(), "modus-next-spindle-"));
  try {
    const paths = tempPaths(root);
    mkdirSync(paths.homingCanon, { recursive: true });
    writePrompt(root, "The General wants remember-that commands to write durable meaning into Homing.", "codex:test:1");
    writePrompt(root, "remember that stuff", "codex:test:2");

    const receipt = runHomingSpindle(paths, { limit: 20, apply: true });

    assert.equal(receipt.promoted_count, 1);
    assert.equal(receipt.queued_count, 0);
    const canon = readFileSync(receipt.promoted[0]?.canon_path ?? "", "utf8");
    assert.match(canon, /remember-that commands to write durable meaning into Homing/);
    assert.doesNotMatch(canon, /remember that stuff/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Spindle never promotes Codex automation prompts", () => {
  const root = mkdtempSync(join(tmpdir(), "modus-next-spindle-"));
  try {
    const paths = tempPaths(root);
    mkdirSync(paths.homingCanon, { recursive: true });
    writePrompt(
      root,
      "Automation: Homing Spindle\nRun the pass for durable-memory language such as `remember that` or `keep in mind`.",
      "codex:test:automation",
    );
    const receipt = runHomingSpindle(paths, { limit: 20, apply: true });
    assert.equal(receipt.promoted_count, 0);
    assert.equal(receipt.locked_count, 1);
    assert.equal(receipt.homing_writes, false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Spindle queued candidates can be approved into Homing", () => {
  const root = mkdtempSync(join(tmpdir(), "modus-next-spindle-"));
  try {
    const paths = tempPaths(root);
    mkdirSync(paths.homingCanon, { recursive: true });
    writePrompt(root, "remember that tomorrow we need to verify the review queue.", "codex:test:review");

    const scanReceipt = runHomingSpindle(paths, { limit: 20, apply: true });
    assert.equal(scanReceipt.promoted_count, 0);
    assert.equal(scanReceipt.queued_count, 1);

    const listed = listHomingSpindleCandidates(paths, { limit: 10 });
    assert.equal(listed.count, 1);
    const candidateId = listed.candidates[0]?.candidate_id ?? "";
    assert.match(candidateId, /^spindle:/);

    const decisionReceipt = decideHomingSpindleCandidate(paths, {
      candidateId,
      decision: "approve",
      reason: "Reviewed by General; durable enough for canonical memory.",
      apply: true,
    });
    assert.equal(decisionReceipt.found, true);
    assert.equal(decisionReceipt.homing_writes, true);
    assert.match(readFileSync(decisionReceipt.row.canon_path, "utf8"), /verify the review queue/);

    const remaining = listHomingSpindleCandidates(paths, { limit: 10 });
    assert.equal(remaining.count, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
