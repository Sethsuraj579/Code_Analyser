import path from "node:path";
import { runGeminiCli } from "../../core/adapter/geminiCli";
import { BenchmarkResult } from "../../core/types";
import {
  buildBaselinePrompt,
  ensureDir,
  loadTasks,
  parseArg,
  parseBooleanArg,
  passFromExpected,
  promptTokens,
  writeJson
} from "./common";

const repoPath = process.cwd();
const tasksPath = parseArg("tasks", "eval/tasks/sample-tasks.json")!;
const reportPath = parseArg("report", "eval/reports/baseline-report.json")!;
const dryRun = parseBooleanArg("dryRun", true);
const model = parseArg("model");

const tasks = loadTasks(repoPath, tasksPath);
const results: BenchmarkResult[] = [];

for (const task of tasks) {
  const prompt = buildBaselinePrompt(task.query, repoPath, task.files);
  const start = Date.now();
  const run = runGeminiCli({ prompt, dryRun, model });

  results.push({
    taskId: task.id,
    variant: "baseline",
    inputTokens: promptTokens(prompt),
    outputTokens: promptTokens(run.stdout),
    durationMs: Date.now() - start,
    passed: dryRun ? null : passFromExpected(run.stdout, task.expectedContains),
    error: run.exitCode === 0 ? undefined : run.stderr || `exit ${run.exitCode}`
  });
}

const summary = {
  generatedAt: new Date().toISOString(),
  tasks: tasks.length,
  dryRun,
  avgInputTokens: Math.round(results.reduce((sum, r) => sum + r.inputTokens, 0) / Math.max(1, results.length)),
  avgOutputTokens: Math.round(results.reduce((sum, r) => sum + r.outputTokens, 0) / Math.max(1, results.length)),
  avgDurationMs: Math.round(results.reduce((sum, r) => sum + r.durationMs, 0) / Math.max(1, results.length)),
  passRate: (() => {
    const scored = results.filter((r) => r.passed !== null);
    if (scored.length === 0) return null;
    return scored.filter((r) => r.passed === true).length / scored.length;
  })(),
  results
};

const absoluteReport = path.join(repoPath, reportPath);
ensureDir(path.dirname(absoluteReport));
writeJson(absoluteReport, summary);

console.log(`Baseline report: ${path.relative(repoPath, absoluteReport)}`);
console.log(`Tasks: ${tasks.length}, dryRun=${dryRun}`);
