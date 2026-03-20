import { FILE_SYMBOL, buildSymbolGraph } from "../graph/buildSymbolGraph";
import { ContextPlan, PlanContextOptions, SkeletonRecord, SymbolRef } from "../types";
import { estimateTokensForObject } from "./tokenizer";

interface ScoredFile {
  filePath: string;
  score: number;
  reason: string;
}

function splitIdentifierLike(value: string): string[] {
  return value
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_\-/]+/g, " ")
    .split(/\s+/)
    .map((w) => w.trim().toLowerCase())
    .filter((w) => w.length >= 2);
}

function tokenizeQuery(query: string): string[] {
  const base = splitIdentifierLike(query);
  const expanded = new Set<string>(base);
  const aliases: Record<string, string[]> = {
    database: ["db"],
    db: ["database"],
    mongo: ["mongodb", "mongoose", "collection"],
    mongodb: ["mongo", "mongoose", "collection", "nosql"],
    mongoose: ["mongo", "mongodb", "schema", "model"],
    collection: ["collections", "mongo", "mongodb"],
    collections: ["collection", "mongo", "mongodb"],
    aggregate: ["aggregation", "pipeline"],
    aggregation: ["aggregate", "pipeline"],
    pipeline: ["aggregate", "aggregation"],
    query: ["find", "filter"],
    index: ["indexes", "indexed"],
    indexes: ["index"],
    repository: ["repo"],
    authentication: ["auth"],
    configuration: ["config"]
  };

  for (const token of base) {
    if (token.endsWith("ing") && token.length > 4) {
      expanded.add(token.slice(0, -3));
    }
    if (token.endsWith("ed") && token.length > 3) {
      expanded.add(token.slice(0, -2));
    }
    if (token.endsWith("s") && token.length > 3) {
      expanded.add(token.slice(0, -1));
    }

    const mapped = aliases[token];
    if (mapped) {
      for (const alias of mapped) {
        expanded.add(alias);
      }
    }
  }

  return [...expanded];
}

function matchCount(tokens: string[], values: string[]): number {
  const joined = values.join(" ").toLowerCase();
  let score = 0;

  for (const token of tokens) {
    if (joined.includes(token)) {
      score += 1;
    }
  }

  return score;
}

function findEntrySymbols(tokens: string[], skeleton: SkeletonRecord[]): Array<{ ref: SymbolRef; score: number }> {
  const entries: Array<{ ref: SymbolRef; score: number }> = [];

  for (const record of skeleton) {
    for (const exp of record.exports) {
      const nameTokens = splitIdentifierLike(exp.name);
      const nameScore = matchCount(tokens, [exp.name, ...nameTokens]);
      const docScore = exp.doc ? matchCount(tokens, [exp.doc]) : 0;
      const signatureScore = exp.signature ? matchCount(tokens, [exp.signature]) : 0;
      const pathScore = matchCount(tokens, [record.filePath]);

      const weightedScore = nameScore * 5 + docScore * 3 + signatureScore * 2 + pathScore;
      if (weightedScore > 0) {
        entries.push({
          ref: { filePath: record.filePath, symbol: exp.name },
          score: weightedScore
        });
      }
    }
  }

  entries.sort((a, b) => b.score - a.score || a.ref.filePath.localeCompare(b.ref.filePath) || a.ref.symbol.localeCompare(b.ref.symbol));
  return entries;
}

function symbolKey(ref: SymbolRef): string {
  return `${ref.filePath}::${ref.symbol}`;
}

function parseSymbolKey(key: string): SymbolRef {
  const idx = key.lastIndexOf("::");
  if (idx < 0) {
    return { filePath: key, symbol: FILE_SYMBOL };
  }
  return {
    filePath: key.slice(0, idx),
    symbol: key.slice(idx + 2)
  };
}

function bfsHotSymbols(start: Array<{ ref: SymbolRef; score: number }>, graph: Map<string, Set<string>>, maxHops: number): Map<string, { hop: number; seedScore: number }> {
  const distance = new Map<string, { hop: number; seedScore: number }>();
  const queue: Array<{ key: string; hop: number; seedScore: number }> = [];

  for (const seed of start) {
    const key = symbolKey(seed.ref);
    distance.set(key, { hop: 0, seedScore: seed.score });
    queue.push({ key, hop: 0, seedScore: seed.score });
  }

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current.hop >= maxHops) {
      continue;
    }

    const neighbors = graph.get(current.key);
    if (!neighbors) {
      continue;
    }

    for (const next of neighbors) {
      if (!distance.has(next)) {
        distance.set(next, { hop: current.hop + 1, seedScore: current.seedScore });
        queue.push({ key: next, hop: current.hop + 1, seedScore: current.seedScore });
      }
    }
  }

  return distance;
}

function collectHotSymbolsFromDistance(distance: Map<string, { hop: number; seedScore: number }>): SymbolRef[] {
  const out: SymbolRef[] = [];
  for (const key of distance.keys()) {
    const ref = parseSymbolKey(key);
    if (ref.symbol !== FILE_SYMBOL) {
      out.push(ref);
    }
  }
  return out;
}

function scoreFiles(entryFiles: Set<string>, distance: Map<string, { hop: number; seedScore: number }>): ScoredFile[] {
  const scoreByFile = new Map<string, { score: number; reason: string }>();

  for (const [symbol, info] of distance.entries()) {
    const ref = parseSymbolKey(symbol);
    const filePath = ref.filePath;
    const isEntry = entryFiles.has(filePath);
    const hopPenalty = info.hop * 3;
    const base = isEntry ? 100 : 20;
    const score = Math.max(1, base + info.seedScore - hopPenalty);
    const reason = isEntry
      ? `entry symbol match (${ref.symbol})`
      : `symbol dependency hop ${info.hop} via ${ref.symbol}`;

    const prev = scoreByFile.get(filePath);
    if (!prev || score > prev.score) {
      scoreByFile.set(filePath, { score, reason });
    }
  }

  const scored: ScoredFile[] = [];

  for (const [filePath, value] of scoreByFile.entries()) {
    scored.push({ filePath, score: value.score, reason: value.reason });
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
  const rankedEntries = findEntrySymbols(tokens, options.skeleton);
  const entrySymbols = rankedEntries.map((e) => e.ref);

  const entryFiles = new Set(rankedEntries.map((s) => s.ref.filePath));
  const graph = buildSymbolGraph(options.skeleton);

  const seeded = rankedEntries.slice(0, 12);
  const distance = bfsHotSymbols(seeded, graph, options.maxHops);

  for (const seed of seeded) {
    const key = symbolKey(seed.ref);
    if (!distance.has(key)) {
      distance.set(key, { hop: 0, seedScore: seed.score });
    }
  }

  if (distance.size === 0) {
    // Fallback to include first symbol when no query symbol match exists.
    const firstFile = options.skeleton[0];
    const firstSymbol = firstFile?.exports[0]?.name ?? FILE_SYMBOL;
    if (firstFile) {
      const fallback: SymbolRef = { filePath: firstFile.filePath, symbol: firstSymbol };
      distance.set(symbolKey(fallback), { hop: 0, seedScore: 1 });
      entryFiles.add(firstFile.filePath);
    }
  }

  const scored = scoreFiles(entryFiles, distance);
  const recordsByFile = new Map(options.skeleton.map((s) => [s.filePath, s]));
  const picked = pickFilesWithinBudget(scored, recordsByFile, options.tokenBudget);

  return {
    query: options.query,
    entrySymbols,
    hotPaths: collectHotSymbolsFromDistance(distance).filter((s) => picked.files.includes(s.filePath)),
    selectedFiles: picked.files,
    tokenBudget: options.tokenBudget,
    estimatedTokens: picked.estimatedTokens,
    reasonsByFile: picked.reasonsByFile
  };
}
