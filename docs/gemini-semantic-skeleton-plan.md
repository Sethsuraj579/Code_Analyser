# Gemini-CLI Semantic Skeleton Blueprint

## 1) Goal and Scope
Build a lightweight layer on top of `gemini-cli` (as a VS Code extension or MCP server) that reduces context size while preserving task quality.

Primary strategy:
1. Semantic skeleton first: parse TypeScript code and keep only API-shape information.
2. Hot-path loading second: follow dependencies and call paths from query-relevant symbols.
3. File ranking later: use scoring only after skeleton + hot paths are stable.

Success criteria (early):
- Token reduction is measurable and significant.
- Task success rate does not regress materially.
- Cost reduction follows token reduction.

## 2) Recommended Delivery Shape
Prefer this order:
1. Internal prototype library (`core/`) with no editor coupling.
2. MCP server wrapper (`mcp-server/`) for portability.
3. Optional VS Code extension wrapper (`vscode-extension/`) only if UX requires it.

Reason: this keeps the logic testable and avoids heavy forking.

## 3) System Architecture

### 3.1 High-level Flow
1. User query arrives.
2. Candidate files are discovered (basic heuristics first, ranking later).
3. Semantic skeleton is generated for candidates.
4. Query-symbol mapping identifies entry symbols.
5. Dependency/call-path follower expands to hot-path files/symbols.
6. Context pack is assembled (skeleton + selective raw snippets where needed).
7. Send to `gemini-cli`.
8. Log metrics (tokens, latency, cost estimate, task outcome).

### 3.2 Core Modules
- `ingest`: repository scan and incremental file indexing.
- `skeleton`: AST-based symbol/signature/doc extraction via `ts-morph`.
- `graph`: import graph + symbol-level call edges.
- `selector`: hot-path expansion and context budgeting.
- `packer`: prompt/context renderer for `gemini-cli`.
- `eval`: benchmark runner and metric recorder.

## 4) Tools and Dependencies You Need

### 4.1 Must-have (MVP)
- Runtime: `node` (LTS), `typescript`.
- AST/symbol extraction: `ts-morph` (built on TS compiler API).
- Graphs: lightweight in-memory graph (`graphlib` optional).
- CLI schema/validation: `zod`.
- Testing: `vitest`.
- Logging/metrics: `pino` + simple JSONL metric sink.

### 4.2 For MCP Server path
- MCP SDK for TypeScript (Model Context Protocol server package).
- Transport: stdio (start simple).

### 4.3 For VS Code extension path (optional wrapper)
- VS Code extension API.
- Command palette entry + settings for token budget and expansion depth.

### 4.4 Benchmarking and token accounting
- Tokenizer compatible with your target model family (or provider tokenizer API).
- Dataset harness: JSON tasks with expected outcomes.

## 5) Data Contracts (important early)

### 5.1 Semantic Skeleton Record
```ts
interface SkeletonRecord {
  filePath: string;
  language: "ts" | "tsx" | "js" | "jsx";
  moduleDoc?: string;
  exports: ExportSymbol[];
  imports: ImportSymbol[];
}

interface ExportSymbol {
  name: string;
  kind: "function" | "class" | "interface" | "type" | "const" | "enum";
  signature?: string;      // canonical printed signature
  doc?: string;            // jsdoc summary only
  members?: string[];      // class/interface surface
  location: { line: number; col: number };
}

interface ImportSymbol {
  source: string;
  names: string[];
}
```

### 5.2 Graph Model
```ts
interface CodeGraph {
  fileImports: Array<{ from: string; to: string }>;
  symbolCalls: Array<{ from: SymbolRef; to: SymbolRef }>;
}

interface SymbolRef {
  filePath: string;
  symbol: string;
}
```

### 5.3 Query Plan Output
```ts
interface ContextPlan {
  query: string;
  entrySymbols: SymbolRef[];
  hotPaths: SymbolRef[];
  selectedFiles: string[];
  tokenBudget: number;
  estimatedTokens: number;
}
```

## 6) Step-by-Step Implementation Plan

### Phase 0: Baseline and harness (1-2 days)
1. Build a tiny runner that sends full-file context to `gemini-cli`.
2. Record baseline metrics per task:
   - input tokens
   - output tokens
   - latency
   - estimated cost
   - pass/fail (task success)
3. Freeze 20-50 representative tasks (bug fix, refactor, feature, explanation).

Deliverable:
- `eval/baseline-report.json`

### Phase 1: Semantic skeleton MVP (3-5 days)
1. Parse project with `ts-morph` project API.
2. For each source file, extract:
   - module-level doc
   - exports and signatures
   - key docs (JSDoc summaries)
   - imports
3. Exclude implementation bodies by default.
4. Add CLI command: `build-skeleton --repo <path> --out <dir>`.
5. Unit test extraction quality on fixtures.

Deliverables:
- `core/skeleton/*`
- `artifacts/skeleton/*.json`
- `tests/skeleton/*.test.ts`

### Phase 2: Hot-path dependency follower (3-5 days)
1. Build file-level import graph from skeleton import data.
2. Add symbol-level call hints:
   - Start simple: exported function/class member references.
   - Keep confidence scores; avoid pretending exactness where unsure.
3. Query analysis:
   - Map query terms to symbols/files.
   - Seed entry symbols.
4. Expand N hops (configurable), respecting token budget.
5. Return ordered context plan.

Deliverables:
- `core/graph/*`
- `core/selector/*`
- `tests/selector/*.test.ts`

### Phase 3: Context packer + gemini-cli adapter (2-3 days)
1. Render concise prompt sections:
   - task
   - selected skeleton slices
   - tiny raw code snippets only for ambiguous hotspots
2. Add budget guardrails (hard cap + graceful truncation).
3. Add explainability block:
   - why each file/symbol was selected.

Deliverables:
- `core/packer/*`
- `core/adapter/geminiCli.ts`

### Phase 4: MCP server wrapper (2-4 days)
1. Expose tools:
   - `build_skeleton`
   - `plan_context`
   - `run_query`
   - `get_metrics`
2. Keep server stateless first; add optional local cache.

Deliverables:
- `mcp-server/src/index.ts`
- MCP tool schemas

### Phase 5: Evaluation and tuning (ongoing)
1. Compare baseline vs skeleton+hot-path on same task set.
2. Track:
   - token delta %
   - task success delta
   - latency delta
   - cost delta
3. Tune hop count, symbol thresholds, and snippet policy.
4. Only after stable gains, add file ranking model.

## 7) Metrics Framework

### 7.1 Primary KPIs
- `token_reduction_pct` = `(baseline_tokens - new_tokens) / baseline_tokens`
- `task_success_rate`
- `cost_per_task`

### 7.2 Guardrail KPIs
- `wrong_context_incidents` (missed critical file)
- `fallback_rate` (times system had to include raw files)
- `planning_latency_ms`

### 7.3 Acceptance gates
- Gate A (MVP): >= 35% token reduction, <= 3% absolute success drop.
- Gate B (pre-rollout): >= 50% token reduction, no statistically meaningful success drop.

## 8) Suggested Repository Layout
```text
surajchat/
  core/
    ingest/
    skeleton/
    graph/
    selector/
    packer/
    adapter/
  mcp-server/
    src/
  vscode-extension/
    src/
  eval/
    tasks/
    runners/
    reports/
  tests/
    fixtures/
    skeleton/
    selector/
  docs/
    gemini-semantic-skeleton-plan.md
```

## 9) Minimal MCP Tool Surface
1. `build_skeleton(repoPath, includeGlobs?, excludeGlobs?)`
2. `plan_context(query, repoPath, tokenBudget, maxHops)`
3. `run_query(query, contextPlanId | inlinePlan)`
4. `metrics_summary(range?)`

## 10) Practical Execution Order (what to do first)
1. Implement baseline harness.
2. Implement skeleton extractor.
3. Verify token reduction on 10 tasks.
4. Implement hot-path follower.
5. Re-run benchmarks on 20-50 tasks.
6. Wrap as MCP server.
7. Decide if VS Code extension wrapper is still needed.

## 11) Risks and Mitigations
- Risk: skeleton hides needed implementation detail.
  - Mitigation: targeted snippet fallback per selected symbol.
- Risk: call graph inaccuracies in dynamic TS patterns.
  - Mitigation: confidence-scored edges + conservative expansion.
- Risk: over-pruning harms success rate.
  - Mitigation: strict guardrail on success delta and automatic fallback.

## 12) Definition of Done
- Reproducible benchmark report exists.
- Token reduction and success targets are met.
- MCP tools are stable and documented.
- One-command local run for end-to-end flow exists.
