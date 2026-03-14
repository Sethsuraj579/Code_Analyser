import path from "node:path";
import { SkeletonRecord } from "../types";

export type ImportGraph = Map<string, Set<string>>;

function normalizeFile(filePath: string): string {
  return filePath.replaceAll("\\", "/");
}

function withExtension(filePath: string): string[] {
  if (path.extname(filePath)) {
    return [filePath];
  }
  return [".ts", ".tsx", ".js", ".jsx", "/index.ts", "/index.tsx", "/index.js", "/index.jsx"].map((suffix) => `${filePath}${suffix}`);
}

function resolveImport(fromFile: string, importPath: string, knownFiles: Set<string>): string | undefined {
  if (!importPath.startsWith(".")) {
    return undefined;
  }

  const baseDir = path.posix.dirname(normalizeFile(fromFile));
  const joined = path.posix.normalize(path.posix.join(baseDir, importPath));
  const options = withExtension(joined);

  for (const candidate of options) {
    if (knownFiles.has(candidate)) {
      return candidate;
    }
  }

  return undefined;
}

export function buildImportGraph(skeleton: SkeletonRecord[]): ImportGraph {
  const graph: ImportGraph = new Map();
  const knownFiles = new Set(skeleton.map((s) => normalizeFile(s.filePath)));

  for (const record of skeleton) {
    const fromFile = normalizeFile(record.filePath);
    if (!graph.has(fromFile)) {
      graph.set(fromFile, new Set());
    }

    for (const imp of record.imports) {
      const resolved = resolveImport(fromFile, imp.source, knownFiles);
      if (resolved) {
        graph.get(fromFile)!.add(resolved);
      }
    }
  }

  return graph;
}
