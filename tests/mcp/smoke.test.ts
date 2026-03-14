import path from "node:path";
import { ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";

interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

class StdioJsonRpcClient {
  private readonly proc: ChildProcessWithoutNullStreams;
  private stdoutBuffer = Buffer.alloc(0);
  private readonly pending = new Map<string | number, { resolve: (v: JsonRpcResponse) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  private nextId = 1;

  constructor(proc: ChildProcessWithoutNullStreams) {
    this.proc = proc;
    this.proc.stdout.on("data", (chunk: Buffer) => {
      this.stdoutBuffer = Buffer.concat([this.stdoutBuffer, chunk]);
      this.drainResponses();
    });
    this.proc.stderr.on("data", () => {
      // Keep stderr attached for easier debugging if this test fails.
    });
    this.proc.on("exit", () => {
      for (const [, pending] of this.pending) {
        clearTimeout(pending.timer);
        pending.reject(new Error("MCP process exited before response"));
      }
      this.pending.clear();
    });
  }

  private parseFramedMessages(): Buffer[] {
    const messages: Buffer[] = [];

    while (true) {
      const headerEnd = this.stdoutBuffer.indexOf("\r\n\r\n");
      if (headerEnd < 0) {
        break;
      }

      const header = this.stdoutBuffer.subarray(0, headerEnd).toString("utf8");
      const contentLengthLine = header
        .split("\r\n")
        .find((line) => line.toLowerCase().startsWith("content-length:"));

      if (!contentLengthLine) {
        throw new Error("Missing Content-Length in MCP response");
      }

      const contentLength = Number(contentLengthLine.split(":")[1]?.trim());
      if (!Number.isFinite(contentLength) || contentLength < 0) {
        throw new Error("Invalid Content-Length in MCP response");
      }

      const start = headerEnd + 4;
      const end = start + contentLength;
      if (this.stdoutBuffer.length < end) {
        break;
      }

      messages.push(this.stdoutBuffer.subarray(start, end));
      this.stdoutBuffer = this.stdoutBuffer.subarray(end);
    }

    return messages;
  }

  private drainResponses(): void {
    const messages = this.parseFramedMessages();
    for (const msg of messages) {
      const parsed = JSON.parse(msg.toString("utf8")) as JsonRpcResponse;
      if (parsed.id === null || parsed.id === undefined) {
        continue;
      }

      const pending = this.pending.get(parsed.id);
      if (!pending) {
        continue;
      }

      clearTimeout(pending.timer);
      this.pending.delete(parsed.id);
      pending.resolve(parsed);
    }
  }

  sendNotification(method: string, params?: unknown): void {
    const payload = {
      jsonrpc: "2.0",
      method,
      params
    };
    this.write(payload);
  }

  sendRequest(method: string, params?: unknown, timeoutMs = 10000): Promise<JsonRpcResponse> {
    const id = this.nextId++;
    const payload = {
      jsonrpc: "2.0",
      id,
      method,
      params
    };

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timed out waiting for response to method: ${method}`));
      }, timeoutMs);

      this.pending.set(id, { resolve, reject, timer });
      this.write(payload);
    });
  }

  private write(payload: unknown): void {
    const body = JSON.stringify(payload);
    const contentLength = Buffer.byteLength(body, "utf8");
    this.proc.stdin.write(`Content-Length: ${contentLength}\r\n\r\n${body}`);
  }
}

function spawnMcpServer(): ChildProcessWithoutNullStreams {
  const tsxCli = path.join(process.cwd(), "node_modules", "tsx", "dist", "cli.mjs");
  const serverEntry = path.join(process.cwd(), "mcp-server", "src", "index.ts");

  return spawn(process.execPath, [tsxCli, serverEntry], {
    cwd: process.cwd(),
    stdio: ["pipe", "pipe", "pipe"]
  });
}

const processes: ChildProcessWithoutNullStreams[] = [];

afterEach(() => {
  for (const proc of processes.splice(0, processes.length)) {
    if (!proc.killed) {
      proc.kill("SIGTERM");
    }
  }
});

describe("mcp stdio smoke", () => {
  it("handles initialize -> tools/list -> tools/call(plan_context)", async () => {
    const proc = spawnMcpServer();
    processes.push(proc);
    const client = new StdioJsonRpcClient(proc);

    const init = await client.sendRequest("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "vitest", version: "0.0.0" }
    });

    expect(init.error).toBeUndefined();
    expect(init.result).toBeTruthy();

    client.sendNotification("notifications/initialized", {});

    const toolsList = await client.sendRequest("tools/list", {});
    expect(toolsList.error).toBeUndefined();

    const tools = ((toolsList.result as { tools?: Array<{ name: string }> })?.tools ?? []).map((t) => t.name);
    expect(tools).toContain("build_skeleton");
    expect(tools).toContain("plan_context");
    expect(tools).toContain("run_query");

    const call = await client.sendRequest("tools/call", {
      name: "plan_context",
      arguments: {
        repoPath: process.cwd(),
        query: "how does planContext choose files",
        tokenBudget: 4000,
        maxHops: 2
      }
    }, 30000);

    expect(call.error).toBeUndefined();

    const text = (((call.result as { content?: Array<{ type: string; text?: string }> })?.content ?? [])[0]?.text ?? "") as string;
    expect(text.length).toBeGreaterThan(0);

    const parsed = JSON.parse(text) as { selectedFiles?: string[]; tokenBudget?: number; estimatedTokens?: number };
    expect(Array.isArray(parsed.selectedFiles)).toBe(true);
    expect(parsed.selectedFiles && parsed.selectedFiles.length).toBeGreaterThan(0);
    expect(parsed.tokenBudget).toBe(4000);
    expect(typeof parsed.estimatedTokens).toBe("number");
  }, 45000);
});
