import { buildImportGraph } from "../graph/buildImportGraph";
import { ContextPlan, PlanContextOptions, SkeletonRecord, SymbolRef } from "../types";
import { estimateTokensForObject } from "./tokenizer";

interface ScoredFile {
  filePath: string;
  score: number;
  reason: string;
}

function tokenizeQuery(query: string): string[] {
  return query
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2);
}

function symbolMatches(tokens: string[], value: string): boolean {
  const n = value.toLowerCase();
  return tokens.some((t) => n.includes(t));
}

function findEntrySymbols(tokens: string[], skeleton: SkeletonRecord[]): SymbolRef[] {
  const entries: SymbolRef[] = [];

  for (const record of skeleton) {
    for (const exp of record.exports) {
      if (symbolMatches(tokens, exp.name) || (exp.doc ? symbolMatches(tokens, exp.doc) : false)) {
        entries.push({ filePath: record.filePath, symbol: exp.name });
      }
    }
  }

  return entries;
}

function bfsHotFiles(startFiles: string[], graph: Map<string, Set<string>>, maxHops: number): Map<string, number> {
  const distance = new Map<string, number>();
  const queue: Array<{ file: string; hop: number }> = [];

  for (const sf of startFiles) {
    distance.set(sf, 0);
    queue.push({ file: sf, hop: 0 });
  }

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current.hop >= maxHops) {
      continue;
    }

    const neighbors = graph.get(current.file);
    if (!neighbors) {
      continue;
    }

    for (const next of neighbors) {
      if (!distance.has(next)) {
        distance.set(next, current.hop + 1);
        queue.push({ file: next, hop: current.hop + 1 });
      }
    }
  }

  return distance;
}

function collectHotSymbols(files: string[], skeleton: SkeletonRecord[]): SymbolRef[] {
  const recordsByFile = new Map(skeleton.map((s) => [s.filePath, s]));
  const output: SymbolRef[] = [];

  for (const file of files) {
    const record = recordsByFile.get(file);
    if (!record) {
      continue;
    }

    for (const exp of record.exports) {
      output.push({ filePath: file, symbol: exp.name });
    }
  }

  return output;
}

function scoreFiles(entryFiles: Set<string>, distance: Map<string, number>): ScoredFile[] {
  const scored: ScoredFile[] = [];

  for (const [filePath, hop] of distance.entries()) {
    const isEntry = entryFiles.has(filePath);
    const score = isEntry ? 100 : Math.max(1, 20 - hop * 3);
    const reason = isEntry ? "entry symbol match" : `dependency hop ${hop}`;
    scored.push({ filePath, score, reason });
  }

  scored.sort((a, b) => b.score - a.score || a.filePath.localeCompare(b.filePath));
  return scored;
}

function pickFilesWithinBudget(scored: ScoredFile[], recordsByFile: Map<string, SkeletonRecord>, tokenBudget: number): { files: string[]; reasonsByFile: Record<string, string>; estimatedTokens: number } {
  let tokens = 0;
  const files: string[] = [];
  const reasonsByFile: Record<string, string> = {};

  for (const item of scored) {
    const record = recordsByFile.get(item.filePath);
    if (!record) {
      continue;
    }

    const nextTokens = estimateTokensForObject(record);
    if (files.length > 0 && tokens + nextTokens > tokenBudget) {
      continue;
    }

    files.push(item.filePath);
    reasonsByFile[item.filePath] = item.reason;
    tokens += nextTokens;

    if (tokens >= tokenBudget) {
      break;
    }
  }

  return {
    files,
    reasonsByFile,
    estimatedTokens: tokens
  };
}

export function planContext(options: PlanContextOptions): ContextPlan {
  const tokens = tokenizeQuery(options.query);
  const entrySymbols = findEntrySymbols(tokens, options.skeleton);

  const entryFiles = new Set(entrySymbols.map((s) => s.filePath));
  const graph = buildImportGraph(options.skeleton);

  const distance = bfsHotFiles([...entryFiles], graph, options.maxHops);
  for (const filePath of entryFiles) {
    if (!distance.has(filePath)) {
      distance.set(filePath, 0);
    }
  }

  if (distance.size === 0) {
    // Fallback to include first file when no symbol match exists.
    const first = options.skeleton[0]?.filePath;
    if (first) {
      distance.set(first, 0);
      entryFiles.add(first);
    }
  }

  const scored = scoreFiles(entryFiles, distance);
  const recordsByFile = new Map(options.skeleton.map((s) => [s.filePath, s]));
  const picked = pickFilesWithinBudget(scored, recordsByFile, options.tokenBudget);

  return {
    query: options.query,
    entrySymbols,
    hotPaths: collectHotSymbols(picked.files, options.skeleton),
    selectedFiles: picked.files,
    tokenBudget: options.tokenBudget,
    estimatedTokens: picked.estimatedTokens,
    reasonsByFile: picked.reasonsByFile
  };
}
