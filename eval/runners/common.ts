import fs from "node:fs";
import path from "node:path";
import { BenchmarkTask } from "../../core/types";
import { discoverSourceFiles } from "../../core/ingest/discoverFiles";
import { safeReadText } from "../../core/ingest/readText";
import { estimateTokens } from "../../core/selector/tokenizer";

export function parseArg(name: string, fallback?: string): string | undefined {
  const idx = process.argv.findIndex((arg) => arg === `--${name}`);
  if (idx >= 0 && process.argv[idx + 1]) {
    return process.argv[idx + 1];
  }
  return fallback;
}

export function parseNumberArg(name: string, fallback: number): number {
  const raw = parseArg(name);
  if (!raw) {
    return fallback;
  }
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

export function parseBooleanArg(name: string, fallback: boolean): boolean {
  const raw = parseArg(name);
  if (!raw) {
    return fallback;
  }
  return raw === "1" || raw.toLowerCase() === "true";
}

export function parseNumberListArg(name: string, fallback: number[]): number[] {
  const raw = parseArg(name);
  if (!raw) {
    return fallback;
  }

  const out = raw
    .split(",")
    .map((v) => Number(v.trim()))
    .filter((v) => Number.isFinite(v) && v > 0);

  return out.length > 0 ? out : fallback;
}

export function loadTasks(repoPath: string, relativePath: string): BenchmarkTask[] {
  const full = path.join(repoPath, relativePath);
  const raw = fs.readFileSync(full, "utf8");
  return JSON.parse(raw) as BenchmarkTask[];
}

export function buildBaselinePrompt(query: string, repoPath: string, fileHints?: string[]): string {
  const selected = fileHints && fileHints.length > 0
    ? fileHints.map((f) => path.join(repoPath, f))
    : discoverSourceFiles(repoPath).slice(0, 30);

  const blocks: string[] = [];
  for (const filePath of selected) {
    const content = safeReadText(filePath);
    if (!content) {
      continue;
    }
    blocks.push(`FILE: ${path.relative(repoPath, filePath).replaceAll("\\", "/")}\n${content}`);
  }

  return [
    "You are an engineering assistant.",
    `User request: ${query}`,
    "",
    "Full raw repository context:",
    blocks.join("\n\n")
  ].join("\n");
}

export function passFromExpected(output: string, expectedContains?: string[]): boolean | null {
  if (!expectedContains || expectedContains.length === 0) {
    return null;
  }

  const lower = output.toLowerCase();
  return expectedContains.every((token) => lower.includes(token.toLowerCase()));
}

export function promptTokens(prompt: string): number {
  return estimateTokens(prompt);
}

export function ensureDir(dirPath: string): void {
  fs.mkdirSync(dirPath, { recursive: true });
}

export function writeJson(filePath: string, value: unknown): void {
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2), "utf8");
}
