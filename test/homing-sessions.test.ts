import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  completeHomingSession,
  listHomingSessions,
  showHomingSession,
  startHomingSession,
  updateHomingSession,
} from "../src/homing-sessions.ts";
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

test("Homing session lifecycle writes summarized canonical ledger and receipts", () => {
  const root = mkdtempSync(join(tmpdir(), "modus-next-session-"));
  try {
    const paths = tempPaths(root);
    const start = startHomingSession(paths, {
      title: "Pi DS4 test session",
      purpose: "Verify Pi+DS4 Homing session logging.",
      project: "modus-next",
      harness: "pi",
      model: "deepseek-v4-flash",
      cwd: root,
      sessionFile: join(root, ".pi/session.jsonl"),
      apply: true,
    });

    assert.equal(start.applied, true);
    assert.equal(start.homing_writes, true);
    assert.equal(existsSync(start.session_path), true);
    assert.equal(existsSync(start.receipt_path), true);
    assert.match(readFileSync(start.session_path, "utf8"), /kind: session_log/);
    assert.match(readFileSync(start.session_path, "utf8"), /Pi DS4 test session/);

    const update = updateHomingSession(paths, {
      id: start.session_id,
      note: "Inspected DS4 memory policy and kept raw intake out of Homing.",
      apply: true,
    });
    assert.equal(update.found, true);
    assert.equal(update.homing_writes, true);
    assert.match(readFileSync(start.session_path, "utf8"), /kept raw intake out of Homing/);

    const listed = listHomingSessions(paths, { status: "active", limit: 5 });
    assert.equal(listed.rows.length, 1);
    assert.equal(listed.rows[0]?.id, start.session_id);
    assert.equal(listed.homing_writes, false);

    const shown = showHomingSession(paths, start.session_id);
    assert.equal(shown.found, true);
    assert.match(shown.body, /Homing session log initialized/);

    const completed = completeHomingSession(paths, {
      id: start.session_id,
      summary: "Session ledger verified.",
      outcome: "Pi+DS4 can rely on Homing sessions.",
      apply: true,
    });
    assert.equal(completed.found, true);
    assert.equal(completed.homing_writes, true);
    const finalText = readFileSync(start.session_path, "utf8");
    assert.match(finalText, /status: completed/);
    assert.match(finalText, /Session ledger verified/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Homing session dry-run records receipt without writing canon", () => {
  const root = mkdtempSync(join(tmpdir(), "modus-next-session-"));
  try {
    const paths = tempPaths(root);
    const start = startHomingSession(paths, {
      title: "Dry run session",
      purpose: "No canonical write.",
      apply: false,
    });

    assert.equal(start.applied, false);
    assert.equal(start.homing_writes, false);
    assert.equal(existsSync(start.session_path), false);
    assert.equal(existsSync(start.receipt_path), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
