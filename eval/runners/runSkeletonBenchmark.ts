import path from "node:path";
import { runGeminiCli } from "../../core/adapter/geminiCli";
import { buildSkeletonPrompt } from "../../core/packer/buildPrompt";
import { extractSkeletonForRepo } from "../../core/skeleton/extractor";
import { planContext } from "../../core/selector/planContext";
import { BenchmarkResult, SkeletonRecord } from "../../core/types";
import {
  buildBaselinePrompt,
  ensureDir,
  loadTasks,
  parseArg,
  parseBooleanArg,
  parseNumberArg,
  passFromExpected,
  promptTokens,
  writeJson
} from "./common";

const repoPath = process.cwd();
const tasksPath = parseArg("tasks", "eval/tasks/sample-tasks.json")!;
const reportPath = parseArg("report", "eval/reports/skeleton-benchmark-report.json")!;
const dryRun = parseBooleanArg("dryRun", true);
const model = parseArg("model");
const tokenBudget = parseNumberArg("tokenBudget", 4000);
const maxHops = parseNumberArg("maxHops", 2);

const tasks = loadTasks(repoPath, tasksPath);
const skeleton = extractSkeletonForRepo(repoPath);
const byFile = new Map<string, SkeletonRecord>(skeleton.map((s) => [s.filePath, s]));

const baseline: BenchmarkResult[] = [];
const semantic: BenchmarkResult[] = [];

for (const task of tasks) {
  const baselinePrompt = buildBaselinePrompt(task.query, repoPath, task.files);
  const baseRun = runGeminiCli({ prompt: baselinePrompt, dryRun, model });

  baseline.push({
    taskId: task.id,
    variant: "baseline",
    inputTokens: promptTokens(baselinePrompt),
    outputTokens: promptTokens(baseRun.stdout),
    durationMs: baseRun.durationMs,
    passed: dryRun ? null : passFromExpected(baseRun.stdout, task.expectedContains),
    error: baseRun.exitCode === 0 ? undefined : baseRun.stderr || `exit ${baseRun.exitCode}`
  });

  const plan = planContext({
    query: task.query,
    skeleton,
    tokenBudget,
    maxHops
  });

  const selected = plan.selectedFiles.map((f) => byFile.get(f)).filter((v): v is SkeletonRecord => Boolean(v));
  const semanticPrompt = buildSkeletonPrompt(task.query, plan, selected);
  const semRun = runGeminiCli({ prompt: semanticPrompt, dryRun, model });

  semantic.push({
    taskId: task.id,
    variant: "skeleton",
    inputTokens: promptTokens(semanticPrompt),
    outputTokens: promptTokens(semRun.stdout),
    durationMs: semRun.durationMs,
    passed: dryRun ? null : passFromExpected(semRun.stdout, task.expectedContains),
    error: semRun.exitCode === 0 ? undefined : semRun.stderr || `exit ${semRun.exitCode}`
  });
}

function average(values: number[]): number {
  if (values.length === 0) return 0;
  return Math.round(values.reduce((a, b) => a + b, 0) / values.length);
}

const avgBaseInput = average(baseline.map((r) => r.inputTokens));
const avgSemInput = average(semantic.map((r) => r.inputTokens));
const tokenReductionPct = avgBaseInput === 0 ? 0 : (avgBaseInput - avgSemInput) / avgBaseInput;

const report = {
  generatedAt: new Date().toISOString(),
  dryRun,
  tokenBudget,
  maxHops,
  tasks: tasks.length,
  averages: {
    baselineInputTokens: avgBaseInput,
    skeletonInputTokens: avgSemInput,
    tokenReductionPct,
    baselineDurationMs: average(baseline.map((r) => r.durationMs)),
    skeletonDurationMs: average(semantic.map((r) => r.durationMs))
  },
  baseline,
  skeleton: semantic
};

const absoluteReport = path.join(repoPath, reportPath);
ensureDir(path.dirname(absoluteReport));
writeJson(absoluteReport, report);

console.log(`Skeleton benchmark report: ${path.relative(repoPath, absoluteReport)}`);
console.log(`Average token reduction: ${(tokenReductionPct * 100).toFixed(2)}%`);
