import { spawnSync } from "node:child_process";

export interface GeminiRunOptions {
  prompt: string;
  model?: string;
  dryRun?: boolean;
  timeoutMs?: number;
}

export interface GeminiRunResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  durationMs: number;
}

function parseCommand(command: string): { bin: string; args: string[] } {
  const parts = command.split(" ").filter(Boolean);
  return {
    bin: parts[0],
    args: parts.slice(1)
  };
}

export function runGeminiCli(options: GeminiRunOptions): GeminiRunResult {
  const start = Date.now();
  if (options.dryRun) {
    return {
      stdout: "[dry-run] gemini-cli call skipped",
      stderr: "",
      exitCode: 0,
      durationMs: Date.now() - start
    };
  }

  const command = process.env.GEMINI_CLI_CMD ?? "gemini";
  const model = options.model ?? process.env.GEMINI_MODEL;

  const parsed = parseCommand(command);
  const cliArgs: string[] = [];
  if (model) {
    cliArgs.push("--model", model);
  }
  cliArgs.push(...parsed.args);

  const result = spawnSync(parsed.bin, cliArgs, {
    input: options.prompt,
    encoding: "utf8",
    timeout: options.timeoutMs ?? 120000
  });

  return {
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    exitCode: result.status ?? 1,
    durationMs: Date.now() - start
  };
}
