import path from "node:path";
import fs from "node:fs";
import { runGeminiCli } from "../../core/adapter/geminiCli";
import { buildSkeletonPrompt } from "../../core/packer/buildPrompt";
import { extractSkeletonForRepo } from "../../core/skeleton/extractor";
import { planContext } from "../../core/selector/planContext";
import { BenchmarkResult, BenchmarkTask, SkeletonRecord } from "../../core/types";
import {
  buildBaselinePrompt,
  ensureDir,
  loadTasks,
  parseArg,
  parseBooleanArg,
  parseNumberArg,
  parseNumberListArg,
  passFromExpected,
  promptTokens,
  writeJson
} from "./common";

interface TaskRun {
  taskId: string;
  area?: string;
  difficulty?: string;
  freeTierTokenBudget: number;
  baseline: BenchmarkResult;
  skeleton: BenchmarkResult;
  baselineFitsBudget: boolean;
  skeletonFitsBudget: boolean;
  tokenReductionPct: number;
  qualityStatus: "improved" | "regressed" | "same" | "unknown";
  selectedFiles: string[];
  selectedFileCount: number;
}

function qualityStatusForTask(base: BenchmarkResult, reduced: BenchmarkResult): TaskRun["qualityStatus"] {
  if (base.passed === null || reduced.passed === null) {
    return "unknown";
  }

  if (base.passed === reduced.passed) {
    return "same";
  }

  return reduced.passed ? "improved" : "regressed";
}

function ratio(numerator: number, denominator: number): number {
  if (denominator === 0) {
    return 0;
  }
  return numerator / denominator;
}

function avg(values: number[]): number {
  if (values.length === 0) {
    return 0;
  }
  return Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);
}

function passRate(results: BenchmarkResult[]): number | null {
  const scored = results.filter((r) => r.passed !== null);
  if (scored.length === 0) {
    return null;
  }

  return ratio(scored.filter((r) => r.passed).length, scored.length);
}

function runTask(
  task: BenchmarkTask,
  dryRun: boolean,
  model: string | undefined,
  tokenBudget: number,
  maxHops: number,
  timeoutMs: number,
  skeletonRecords: SkeletonRecord[],
  byFile: Map<string, SkeletonRecord>,
  repoPath: string
): TaskRun {
  const baselinePrompt = buildBaselinePrompt(task.query, repoPath, task.files);
  const baselineRun = runGeminiCli({ prompt: baselinePrompt, dryRun, model, timeoutMs });
  const baselineResult: BenchmarkResult = {
    taskId: task.id,
    variant: "baseline",
    inputTokens: promptTokens(baselinePrompt),
    outputTokens: promptTokens(baselineRun.stdout),
    durationMs: baselineRun.durationMs,
    passed: dryRun || baselineRun.exitCode !== 0
      ? null
      : passFromExpected(baselineRun.stdout, task.expectedContains),
    error: baselineRun.exitCode === 0 ? undefined : baselineRun.stderr || `exit ${baselineRun.exitCode}`
  };

  const plan = planContext({
    query: task.query,
    skeleton: skeletonRecords,
    tokenBudget,
    maxHops
  });

  const selected = plan.selectedFiles.map((f) => byFile.get(f)).filter((v): v is SkeletonRecord => Boolean(v));
  const skeletonPrompt = buildSkeletonPrompt(task.query, plan, selected);
  const skeletonRun = runGeminiCli({ prompt: skeletonPrompt, dryRun, model, timeoutMs });
  const skeletonResult: BenchmarkResult = {
    taskId: task.id,
    variant: "skeleton",
    inputTokens: promptTokens(skeletonPrompt),
    outputTokens: promptTokens(skeletonRun.stdout),
    durationMs: skeletonRun.durationMs,
    passed: dryRun || skeletonRun.exitCode !== 0
      ? null
      : passFromExpected(skeletonRun.stdout, task.expectedContains),
    error: skeletonRun.exitCode === 0 ? undefined : skeletonRun.stderr || `exit ${skeletonRun.exitCode}`
  };

  const freeTierTokenBudget = task.freeTierTokenBudget ?? tokenBudget;

  return {
    taskId: task.id,
    area: task.area,
    difficulty: task.difficulty,
    freeTierTokenBudget,
    baseline: baselineResult,
    skeleton: skeletonResult,
    baselineFitsBudget: baselineResult.inputTokens <= freeTierTokenBudget,
    skeletonFitsBudget: skeletonResult.inputTokens <= freeTierTokenBudget,
    tokenReductionPct: ratio(
      baselineResult.inputTokens - skeletonResult.inputTokens,
      Math.max(1, baselineResult.inputTokens)
    ),
    qualityStatus: qualityStatusForTask(baselineResult, skeletonResult),
    selectedFiles: plan.selectedFiles,
    selectedFileCount: plan.selectedFiles.length
  };
}

const repoPath = parseArg("repoPath", process.cwd())!;
const tasksPath = parseArg("tasks", "eval/tasks/rocketchat-realistic-tasks.json")!;
const reportPath = parseArg("report", "eval/reports/real-world-eval-report.json")!;
const dryRun = parseBooleanArg("dryRun", false);
const model = parseArg("model");
const tokenBudget = parseNumberArg("tokenBudget", 5000);
const maxHops = parseNumberArg("maxHops", 2);
const timeoutMs = parseNumberArg("timeoutMs", 120000);
const budgetThresholds = parseNumberListArg("budgetThresholds", [2000, 4000, 8000]);

const taskFilePath = path.isAbsolute(tasksPath)
  ? tasksPath
  : (() => {
      const localCandidate = path.join(process.cwd(), tasksPath);
      if (fs.existsSync(localCandidate)) {
        return localCandidate;
      }
      return path.join(repoPath, tasksPath);
    })();

const tasks = loadTasks(path.dirname(taskFilePath), path.basename(taskFilePath));
const skeleton = extractSkeletonForRepo(repoPath);
const byFile = new Map<string, SkeletonRecord>(skeleton.map((s) => [s.filePath, s]));

const taskRuns: TaskRun[] = tasks.map((task) =>
  runTask(task, dryRun, model, tokenBudget, maxHops, timeoutMs, skeleton, byFile, repoPath)
);

const baseline = taskRuns.map((run) => run.baseline);
const reduced = taskRuns.map((run) => run.skeleton);

const quality = {
  baselinePassRate: passRate(baseline),
  reducedPassRate: passRate(reduced),
  deltaPassRate: (() => {
    const b = passRate(baseline);
    const r = passRate(reduced);
    return b === null || r === null ? null : r - b;
  })(),
  statuses: {
    improved: taskRuns.filter((run) => run.qualityStatus === "improved").length,
    regressed: taskRuns.filter((run) => run.qualityStatus === "regressed").length,
    same: taskRuns.filter((run) => run.qualityStatus === "same").length,
    unknown: taskRuns.filter((run) => run.qualityStatus === "unknown").length
  },
  unscoredDueToErrors: {
    baseline: baseline.filter((r) => Boolean(r.error)).length,
    reduced: reduced.filter((r) => Boolean(r.error)).length
  }
};

const budgetEvidence = {
  configuredTokenBudget: tokenBudget,
  freeTierFitRate: ratio(taskRuns.filter((run) => run.skeletonFitsBudget).length, taskRuns.length),
  baselineFitRate: ratio(taskRuns.filter((run) => run.baselineFitsBudget).length, taskRuns.length),
  byThreshold: budgetThresholds.map((threshold) => ({
    threshold,
    baselineFitRate: ratio(baseline.filter((r) => r.inputTokens <= threshold).length, baseline.length),
    skeletonFitRate: ratio(reduced.filter((r) => r.inputTokens <= threshold).length, reduced.length)
  })),
  avgSelectedFileCount: avg(taskRuns.map((run) => run.selectedFileCount))
};

const report = {
  generatedAt: new Date().toISOString(),
  dryRun,
  model: model ?? null,
  tasksPath,
  tasks: tasks.length,
  tokenBudget,
  maxHops,
  summary: {
    baselineAvgInputTokens: avg(baseline.map((r) => r.inputTokens)),
    reducedAvgInputTokens: avg(reduced.map((r) => r.inputTokens)),
    tokenReductionPct: ratio(
      avg(baseline.map((r) => r.inputTokens)) - avg(reduced.map((r) => r.inputTokens)),
      Math.max(1, avg(baseline.map((r) => r.inputTokens)))
    ),
    baselineAvgDurationMs: avg(baseline.map((r) => r.durationMs)),
    reducedAvgDurationMs: avg(reduced.map((r) => r.durationMs))
  },
  quality,
  budgetEvidence,
  taskRuns
};

const absoluteReport = path.join(repoPath, reportPath);
ensureDir(path.dirname(absoluteReport));
writeJson(absoluteReport, report);

console.log(`Real-world evaluation report: ${path.relative(repoPath, absoluteReport)}`);
console.log(`Tasks: ${tasks.length}, dryRun=${dryRun}`);
console.log(`Token reduction: ${(report.summary.tokenReductionPct * 100).toFixed(2)}%`);
console.log(`Free-tier fit rate (skeleton): ${(budgetEvidence.freeTierFitRate * 100).toFixed(2)}%`);
