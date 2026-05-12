import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promoteToHoming } from "../src/homing-promotion.ts";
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

test("Homing promotion dry-run writes receipt but not canon", () => {
  const root = mkdtempSync(join(tmpdir(), "modus-next-test-"));
  try {
    const paths = tempPaths(root);
    mkdirSync(join(root, "field-journal/index"), { recursive: true });
    writeFileSync(
      paths.fieldJournalIndex,
      `${JSON.stringify({ entry_id: "field:test", title: "Test field", excerpt: "Approved test signal" })}\n`,
      "utf8",
    );
    const receipt = promoteToHoming(paths, {
      sourceBoundary: "field",
      id: "field:test",
      reason: "test",
      approvedBy: "General",
      apply: false,
    });
    assert.equal(receipt.applied, false);
    assert.equal(receipt.homing_writes, false);
    assert.equal(existsSync(receipt.canon_path), false);
    assert.equal(existsSync(receipt.receipt_path), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Homing promotion apply creates canon markdown", () => {
  const root = mkdtempSync(join(tmpdir(), "modus-next-test-"));
  try {
    const paths = tempPaths(root);
    mkdirSync(join(root, "field-journal/index"), { recursive: true });
    writeFileSync(
      paths.fieldJournalIndex,
      `${JSON.stringify({ entry_id: "field:test", title: "Test field", excerpt: "Approved test signal" })}\n`,
      "utf8",
    );
    const receipt = promoteToHoming(paths, {
      sourceBoundary: "field",
      id: "field:test",
      reason: "test",
      approvedBy: "General",
      apply: true,
    });
    assert.equal(receipt.applied, true);
    assert.equal(receipt.homing_writes, true);
    assert.match(readFileSync(receipt.canon_path, "utf8"), /Approved test signal/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
