import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { showContinuityItem } from "./continuity.ts";
import { showFieldJournalEntry } from "./field-journal.ts";
import { sha256Text } from "./hash.ts";
import type { ModusPaths } from "./paths.ts";
import { utcNow, utcSlug, writeJson } from "./receipts.ts";

export type PromotionSourceBoundary = "field" | "continuity";

export type PromotionInput = {
  sourceBoundary: PromotionSourceBoundary;
  id: string;
  title?: string | undefined;
  summary?: string | undefined;
  reason: string;
  approvedBy: string;
  apply: boolean;
};

function sourceRecord(paths: ModusPaths, boundary: PromotionSourceBoundary, id: string): Record<string, unknown> | undefined {
  if (boundary === "field") {
    return showFieldJournalEntry(paths.fieldJournalIndex, id) as Record<string, unknown> | undefined;
  }
  return showContinuityItem(paths.continuityIndex, id) as Record<string, unknown> | undefined;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function frontmatter(fields: Record<string, string>): string {
  const lines = Object.entries(fields).map(([key, value]) => `${key}: ${JSON.stringify(value)}`);
  return `---\n${lines.join("\n")}\n---\n`;
}

export function promoteToHoming(paths: ModusPaths, input: PromotionInput) {
  const source = sourceRecord(paths, input.sourceBoundary, input.id);
  const createdAt = utcNow();
  const sourceText = JSON.stringify(source ?? {});
  const promotionKey = sha256Text(`${input.sourceBoundary}:${input.id}:${input.reason}:${sourceText}`);
  const title = input.title || text(source?.title) || `Promoted ${input.sourceBoundary} item`;
  const summary = input.summary || text(source?.excerpt) || text(source?.summary) || "No summary provided.";
  const sourceRef = text(source?.entry_id) || text(source?.continuity_item_id) || input.id;
  const sourceSystem = input.sourceBoundary === "field" ? "field_journal_promotion" : "continuity_promotion";
  const canonDir = `${paths.homingCanon}/${sourceSystem}`;
  const canonPath = `${canonDir}/${promotionKey}.md`;
  const queuePath = `${paths.root}/homing/staging/promotion-events.jsonl`;
  const receiptPath = `${paths.runtimeReceipts}/ts-homing-promotions/${utcSlug()}-${promotionKey}.json`;
  const body = `${frontmatter({
    canonical: "true",
    kind: "memory_note",
    promotion_key: promotionKey,
    source_system: sourceSystem,
    source_boundary: input.sourceBoundary,
    source_ref: sourceRef,
    reviewed_at: createdAt,
    reviewed_by: input.approvedBy,
    decision_reason: input.reason,
    content_sha256: sha256Text(summary),
  })}
# ${title}

## Summary

${summary}

## Provenance

- Source boundary: \`${input.sourceBoundary}\`
- Source ref: \`${sourceRef}\`
- Approved by: \`${input.approvedBy}\`
- Decision reason: ${input.reason}
`;
  const event = {
    promoted_at: createdAt,
    promotion_key: promotionKey,
    source_boundary: input.sourceBoundary,
    source_ref: sourceRef,
    canon_path: canonPath,
    approved_by: input.approvedBy,
    reason: input.reason,
    creates_canon: true,
    source_found: Boolean(source),
  };

  if (input.apply) {
    mkdirSync(canonDir, { recursive: true });
    mkdirSync(dirname(queuePath), { recursive: true });
    writeFileSync(canonPath, body, "utf8");
    appendFileSync(queuePath, `${JSON.stringify(event)}\n`, "utf8");
  }

  const receipt = {
    created_at: createdAt,
    mode: input.apply ? "apply" : "dry_run",
    applied: input.apply,
    source_found: Boolean(source),
    homing_writes: input.apply,
    canon_path: canonPath,
    queue_path: queuePath,
    receipt_path: receiptPath,
    event,
  };
  writeJson(receiptPath, receipt);
  return receipt;
}
