import fs from "node:fs";
import path from "node:path";
import { buildSkeletonPrompt } from "../../core/packer/buildPrompt";
import { extractSkeletonForRepo } from "../../core/skeleton/extractor";
import { planContext } from "../../core/selector/planContext";
import { runGeminiCli } from "../../core/adapter/geminiCli";
import { SkeletonRecord } from "../../core/types";
import { z } from "zod";

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: unknown;
}

interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

const buildSkeletonInput = z.object({
  repoPath: z.string(),
  outPath: z.string().optional()
});

const planContextInput = z.object({
  repoPath: z.string(),
  query: z.string(),
  tokenBudget: z.number().int().positive().default(4000),
  maxHops: z.number().int().nonnegative().default(2)
});

const runQueryInput = z.object({
  repoPath: z.string(),
  query: z.string(),
  tokenBudget: z.number().int().positive().default(4000),
  maxHops: z.number().int().nonnegative().default(2),
  dryRun: z.boolean().default(true),
  model: z.string().optional(),
  timeoutMs: z.number().int().positive().optional()
});

function json(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

function writeFramed(payload: unknown): void {
  const body = JSON.stringify(payload);
  const bytes = Buffer.byteLength(body, "utf8");
  process.stdout.write(`Content-Length: ${bytes}\r\n\r\n${body}`);
}

function writeResult(id: string | number | null, result: unknown): void {
  const response: JsonRpcResponse = {
    jsonrpc: "2.0",
    id,
    result
  };
  writeFramed(response);
}

function writeError(id: string | number | null, code: number, message: string, data?: unknown): void {
  const response: JsonRpcResponse = {
    jsonrpc: "2.0",
    id,
    error: { code, message, data }
  };
  writeFramed(response);
}

function toToolResultText(data: unknown): { content: Array<{ type: "text"; text: string }>; isError?: boolean } {
  return {
    content: [{ type: "text", text: json(data) }]
  };
}

function listToolsResult() {
  return {
    tools: [
      {
        name: "build_skeleton",
        description: "Extract semantic skeleton from a repo and optionally persist to disk.",
        inputSchema: {
          type: "object",
          properties: {
            repoPath: { type: "string" },
            outPath: { type: "string" }
          },
          required: ["repoPath"]
        }
      },
      {
        name: "plan_context",
        description: "Build a context plan from semantic skeleton using query, token budget, and hop expansion.",
        inputSchema: {
          type: "object",
          properties: {
            repoPath: { type: "string" },
            query: { type: "string" },
            tokenBudget: { type: "number", default: 4000 },
            maxHops: { type: "number", default: 2 }
          },
          required: ["repoPath", "query"]
        }
      },
      {
        name: "run_query",
        description: "Plan semantic context, build prompt, and execute via gemini-cli adapter.",
        inputSchema: {
          type: "object",
          properties: {
            repoPath: { type: "string" },
            query: { type: "string" },
            tokenBudget: { type: "number", default: 4000 },
            maxHops: { type: "number", default: 2 },
            dryRun: { type: "boolean", default: true },
            model: { type: "string" },
            timeoutMs: { type: "number" }
          },
          required: ["repoPath", "query"]
        }
      }
    ]
  };
}

function ensurePath(filePath: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

function runBuildSkeleton(args: unknown) {
  const input = buildSkeletonInput.parse(args);
  const skeleton = extractSkeletonForRepo(input.repoPath);

  const outPath = input.outPath ?? path.join(input.repoPath, "artifacts/skeleton/skeleton.json");
  ensurePath(outPath);
  fs.writeFileSync(
    outPath,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        repoPath: input.repoPath,
        files: skeleton.length,
        skeleton
      },
      null,
      2
    ),
    "utf8"
  );

  return {
    repoPath: input.repoPath,
    files: skeleton.length,
    outPath,
    sampleFiles: skeleton.slice(0, 5).map((s) => s.filePath)
  };
}

function runPlanContext(args: unknown) {
  const input = planContextInput.parse(args);
  const skeleton = extractSkeletonForRepo(input.repoPath);
  const plan = planContext({
    query: input.query,
    skeleton,
    tokenBudget: input.tokenBudget,
    maxHops: input.maxHops
  });

  return {
    ...plan,
    skeletonFiles: skeleton.length
  };
}

function runQuery(args: unknown) {
  const input = runQueryInput.parse(args);
  const skeleton = extractSkeletonForRepo(input.repoPath);
  const plan = planContext({
    query: input.query,
    skeleton,
    tokenBudget: input.tokenBudget,
    maxHops: input.maxHops
  });

  const selectedByFile = new Map<string, SkeletonRecord>(skeleton.map((s) => [s.filePath, s]));
  const selected = plan.selectedFiles.map((f) => selectedByFile.get(f)).filter((v): v is SkeletonRecord => Boolean(v));

  const prompt = buildSkeletonPrompt(input.query, plan, selected);
  const run = runGeminiCli({
    prompt,
    dryRun: input.dryRun,
    model: input.model,
    timeoutMs: input.timeoutMs
  });

  return {
    plan,
    inputTokensEstimate: Math.ceil(prompt.length / 4),
    cli: {
      exitCode: run.exitCode,
      durationMs: run.durationMs,
      stdout: run.stdout,
      stderr: run.stderr
    }
  };
}

async function handleRequest(request: JsonRpcRequest): Promise<void> {
  const id = request.id ?? null;

  try {
    if (request.method === "initialize") {
      writeResult(id, {
        protocolVersion: "2024-11-05",
        serverInfo: { name: "semantic-skeleton-mcp", version: "0.1.0" },
        capabilities: {
          tools: {}
        }
      });
      return;
    }

    if (request.method === "notifications/initialized") {
      return;
    }

    if (request.method === "tools/list") {
      writeResult(id, listToolsResult());
      return;
    }

    if (request.method === "tools/call") {
      const params = request.params as { name?: string; arguments?: unknown } | undefined;
      const toolName = params?.name;
      const toolArgs = params?.arguments;

      if (!toolName) {
        writeError(id, -32602, "Missing tool name");
        return;
      }

      if (toolName === "build_skeleton") {
        writeResult(id, toToolResultText(runBuildSkeleton(toolArgs)));
        return;
      }

      if (toolName === "plan_context") {
        writeResult(id, toToolResultText(runPlanContext(toolArgs)));
        return;
      }

      if (toolName === "run_query") {
        writeResult(id, toToolResultText(runQuery(toolArgs)));
        return;
      }

      writeError(id, -32601, `Unknown tool: ${toolName}`);
      return;
    }

    writeError(id, -32601, `Method not found: ${request.method}`);
  } catch (error) {
    if (error instanceof z.ZodError) {
      writeError(id, -32602, "Invalid params", error.issues);
      return;
    }

    const message = error instanceof Error ? error.message : "Unknown server error";
    writeError(id, -32000, message);
  }
}

let buffer = Buffer.alloc(0);

function parseMessagesFromBuffer(): Array<Buffer> {
  const messages: Buffer[] = [];

  while (true) {
    const headerEnd = buffer.indexOf("\r\n\r\n");
    if (headerEnd < 0) {
      break;
    }

    const headerRaw = buffer.subarray(0, headerEnd).toString("utf8");
    const contentLengthHeader = headerRaw
      .split("\r\n")
      .find((line) => line.toLowerCase().startsWith("content-length:"));

    if (!contentLengthHeader) {
      throw new Error("Missing Content-Length header");
    }

    const contentLength = Number(contentLengthHeader.split(":")[1]?.trim());
    if (!Number.isFinite(contentLength) || contentLength < 0) {
      throw new Error("Invalid Content-Length header");
    }

    const messageStart = headerEnd + 4;
    const messageEnd = messageStart + contentLength;
    if (buffer.length < messageEnd) {
      break;
    }

    const body = buffer.subarray(messageStart, messageEnd);
    messages.push(body);
    buffer = buffer.subarray(messageEnd);
  }

  return messages;
}

process.stdin.on("data", (chunk: Buffer) => {
  buffer = Buffer.concat([buffer, chunk]);

  try {
    const bodies = parseMessagesFromBuffer();
    for (const body of bodies) {
      const request = JSON.parse(body.toString("utf8")) as JsonRpcRequest;
      void handleRequest(request);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Malformed JSON-RPC message";
    writeError(null, -32700, message);
  }
});
