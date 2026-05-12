import { basename, dirname } from "node:path";
import { listFilesRecursive, readMarkdownFrontmatter } from "./io.ts";

export type MemoryNote = {
  id: string;
  path: string;
  sourceSystem: string;
  title: string;
  summary: string;
  reviewedAt?: string | undefined;
};

function firstHeading(body: string): string {
  const match = body.match(/^#\s+(.+)$/m);
  return match?.[1]?.trim() ?? "Untitled memory";
}

function summary(body: string): string {
  const match = body.match(/## Summary\s+([\s\S]*?)(?:\n## |\n?$)/);
  const value = match?.[1]?.trim().replace(/\s+/g, " ");
  return value && value.length > 0 ? value : "No summary available.";
}

export function listMemoryNotes(canonRoot: string): MemoryNote[] {
  return listFilesRecursive(canonRoot, ".md").map((path) => {
    const { frontmatter, body } = readMarkdownFrontmatter(path);
    return {
      id: frontmatter.promotion_key ?? basename(path, ".md"),
      path,
      sourceSystem: frontmatter.source_system ?? basename(dirname(path)),
      title: firstHeading(body),
      summary: summary(body),
      reviewedAt: frontmatter.reviewed_at,
    };
  });
}

export function searchMemoryNotes(canonRoot: string, query: string, limit: number): MemoryNote[] {
  const needle = query.trim().toLowerCase();
  if (!needle) {
    return listMemoryNotes(canonRoot).slice(0, limit);
  }
  return listMemoryNotes(canonRoot)
    .filter((note) => `${note.title}\n${note.summary}\n${note.sourceSystem}`.toLowerCase().includes(needle))
    .slice(0, limit);
}

export function showMemoryNote(canonRoot: string, id: string): MemoryNote | undefined {
  return listMemoryNotes(canonRoot).find((note) => note.id === id || note.path.endsWith(`${id}.md`));
}
