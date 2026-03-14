import { ContextPlan, SkeletonRecord } from "../types";

function renderSkeletonRecord(record: SkeletonRecord): string {
  const exportsText = record.exports
    .map((exp) => {
      const parts = [
        `- ${exp.kind} ${exp.name}`,
        exp.signature ? `signature: ${exp.signature}` : "",
        exp.doc ? `doc: ${exp.doc}` : ""
      ].filter(Boolean);
      return parts.join(" | ");
    })
    .join("\n");

  const importsText = record.imports
    .map((imp) => `- from ${imp.source}: ${imp.names.join(", ")}`)
    .join("\n");

  return [
    `FILE: ${record.filePath}`,
    record.moduleDoc ? `MODULE_DOC: ${record.moduleDoc}` : "",
    "EXPORTS:",
    exportsText || "- (none)",
    "IMPORTS:",
    importsText || "- (none)"
  ]
    .filter(Boolean)
    .join("\n");
}

export function buildSkeletonPrompt(query: string, plan: ContextPlan, selected: SkeletonRecord[]): string {
  const reasonLines = plan.selectedFiles.map((f) => `- ${f}: ${plan.reasonsByFile[f] ?? "selected"}`).join("\n");

  const blocks = selected.map((record) => renderSkeletonRecord(record)).join("\n\n");

  return [
    "You are an engineering assistant.",
    "Use the semantic skeleton below to answer the request.",
    `User request: ${query}`,
    "",
    "Selected files and reasons:",
    reasonLines || "- (none)",
    "",
    "Semantic skeleton:",
    blocks
  ].join("\n");
}
