import { Node } from "ts-morph";

export function normalizeSignature(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function extractDocSummaryFromComment(comment: string): string | undefined {
  const cleaned = comment
    .replace(/^\/\*\*/, "")
    .replace(/\*\/$/, "")
    .split("\n")
    .map((line) => line.replace(/^\s*\*\s?/, "").trim())
    .filter(Boolean);

  if (cleaned.length === 0) {
    return undefined;
  }

  return cleaned[0];
}

export function getJsDocSummary(node: Node): string | undefined {
  const comments = node.getLeadingCommentRanges();
  for (const c of comments) {
    const text = c.getText();
    if (text.startsWith("/**")) {
      const summary = extractDocSummaryFromComment(text);
      if (summary) {
        return summary;
      }
    }
  }

  return undefined;
}
