import { buildImportGraph } from "./buildImportGraph";
import { SkeletonRecord } from "../types";

export type SymbolGraph = Map<string, Set<string>>;

export const FILE_SYMBOL = "__file__";

function symbolKey(filePath: string, symbol: string): string {
  return `${filePath}::${symbol}`;
}

function addEdge(graph: SymbolGraph, from: string, to: string): void {
  if (!graph.has(from)) {
    graph.set(from, new Set());
  }
  graph.get(from)!.add(to);
}

function normalizeName(value: string): string {
  return value.trim().toLowerCase();
}

function importedNames(record: SkeletonRecord): Set<string> {
  const names = new Set<string>();
  for (const imp of record.imports) {
    for (const name of imp.names) {
      names.add(normalizeName(name));
    }
  }
  return names;
}

export function buildSymbolGraph(skeleton: SkeletonRecord[]): SymbolGraph {
  const graph: SymbolGraph = new Map();
  const importGraph = buildImportGraph(skeleton);
  const recordsByFile = new Map(skeleton.map((r) => [r.filePath, r]));

  for (const record of skeleton) {
    const fromFile = record.filePath;
    const fromExports = record.exports.length > 0 ? record.exports.map((e) => e.name) : [FILE_SYMBOL];
    const localImportedNames = importedNames(record);

    for (const fromSymbol of fromExports) {
      const key = symbolKey(fromFile, fromSymbol);
      if (!graph.has(key)) {
        graph.set(key, new Set());
      }
    }

    const neighbors = importGraph.get(fromFile);
    if (!neighbors) {
      continue;
    }

    for (const toFile of neighbors) {
      const target = recordsByFile.get(toFile);
      if (!target) {
        continue;
      }

      const targetExports = target.exports.length > 0 ? target.exports.map((e) => e.name) : [FILE_SYMBOL];
      const matchedTargets = targetExports.filter((name) => localImportedNames.has(normalizeName(name)));
      const candidateTargets = matchedTargets.length > 0 ? matchedTargets : targetExports;

      for (const fromSymbol of fromExports) {
        for (const toSymbol of candidateTargets) {
          addEdge(graph, symbolKey(fromFile, fromSymbol), symbolKey(toFile, toSymbol));
        }
      }
    }
  }

  return graph;
}
