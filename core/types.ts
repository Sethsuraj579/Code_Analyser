export type SourceLanguage = "ts" | "tsx" | "js" | "jsx";

export interface ExportSymbol {
  name: string;
  kind: "function" | "class" | "interface" | "type" | "const" | "enum";
  signature?: string;
  doc?: string;
  members?: string[];
  location: { line: number; col: number };
}

export interface ImportSymbol {
  source: string;
  names: string[];
}

export interface SkeletonRecord {
  filePath: string;
  language: SourceLanguage;
  moduleDoc?: string;
  exports: ExportSymbol[];
  imports: ImportSymbol[];
}

export interface SymbolRef {
  filePath: string;
  symbol: string;
}

export interface ContextPlan {
  query: string;
  entrySymbols: SymbolRef[];
  hotPaths: SymbolRef[];
  selectedFiles: string[];
  tokenBudget: number;
  estimatedTokens: number;
  reasonsByFile: Record<string, string>;
}

export interface PlanContextOptions {
  query: string;
  skeleton: SkeletonRecord[];
  tokenBudget: number;
  maxHops: number;
}

export interface BenchmarkTask {
  id: string;
  query: string;
  files?: string[];
  expectedContains?: string[];
  area?: string;
  difficulty?: "easy" | "medium" | "hard";
  freeTierTokenBudget?: number;
}

export interface BenchmarkResult {
  taskId: string;
  variant: "baseline" | "skeleton";
  inputTokens: number;
  outputTokens: number;
  durationMs: number;
  passed: boolean | null;
  error?: string;
}
