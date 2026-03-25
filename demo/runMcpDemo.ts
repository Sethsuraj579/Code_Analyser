import path from "node:path";
import process from "node:process";
import { ChildProcessWithoutNullStreams, spawn } from "node:child_process";

interface JsonRpcResponse {
	jsonrpc: "2.0";
	id: string | number | null;
	result?: unknown;
	error?: { code: number; message: string; data?: unknown };
}

function parseArg(name: string, fallback?: string): string | undefined {
	const index = process.argv.findIndex((arg) => arg === `--${name}`);
	if (index >= 0 && process.argv[index + 1]) {
		return process.argv[index + 1];
	}

	return fallback;
}

function parseNumberArg(name: string, fallback: number): number {
	const raw = parseArg(name);
	if (!raw) {
		return fallback;
	}

	const value = Number(raw);
	return Number.isFinite(value) ? value : fallback;
}

function parseBooleanArg(name: string, fallback: boolean): boolean {
	const raw = parseArg(name);
	if (!raw) {
		return fallback;
	}

	return raw === "1" || raw.toLowerCase() === "true";
}

class StdioJsonRpcClient {
	private readonly proc: ChildProcessWithoutNullStreams;
	private stdoutBuffer = Buffer.alloc(0);
	private nextId = 1;
	private readonly pending = new Map<number, {
		resolve: (value: JsonRpcResponse) => void;
		reject: (error: Error) => void;
		timer: NodeJS.Timeout;
	}>();

	constructor(proc: ChildProcessWithoutNullStreams) {
		this.proc = proc;

		this.proc.stdout.on("data", (chunk: Buffer) => {
			this.stdoutBuffer = Buffer.concat([this.stdoutBuffer, chunk]);
			this.drainResponses();
		});

		this.proc.on("exit", (code, signal) => {
			const reason = `MCP server exited before response (code=${code ?? "null"}, signal=${signal ?? "null"})`;
			for (const [, pending] of this.pending) {
				clearTimeout(pending.timer);
				pending.reject(new Error(reason));
			}
			this.pending.clear();
		});
	}

	private parseMessages(): Buffer[] {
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
				throw new Error("Missing Content-Length header in MCP response");
			}

			const contentLength = Number(contentLengthLine.split(":")[1]?.trim());
			if (!Number.isFinite(contentLength) || contentLength < 0) {
				throw new Error("Invalid Content-Length header in MCP response");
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
		const messages = this.parseMessages();
		for (const raw of messages) {
			const response = JSON.parse(raw.toString("utf8")) as JsonRpcResponse;
			if (typeof response.id !== "number") {
				continue;
			}

			const pending = this.pending.get(response.id);
			if (!pending) {
				continue;
			}

			clearTimeout(pending.timer);
			this.pending.delete(response.id);
			pending.resolve(response);
		}
	}

	sendNotification(method: string, params?: unknown): void {
		this.write({ jsonrpc: "2.0", method, params });
	}

	sendRequest(method: string, params?: unknown, timeoutMs = 20000): Promise<JsonRpcResponse> {
		const id = this.nextId++;

		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				this.pending.delete(id);
				reject(new Error(`Timed out waiting for MCP response to ${method}`));
			}, timeoutMs);

			this.pending.set(id, { resolve, reject, timer });
			this.write({ jsonrpc: "2.0", id, method, params });
		});
	}

	private write(payload: unknown): void {
		const body = JSON.stringify(payload);
		const length = Buffer.byteLength(body, "utf8");
		this.proc.stdin.write(`Content-Length: ${length}\r\n\r\n${body}`);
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

function parseToolText(result: unknown): unknown {
	const content = (result as { content?: Array<{ type: string; text?: string }> })?.content ?? [];
	const text = content.find((item) => item.type === "text")?.text;
	if (!text) {
		return null;
	}

	return JSON.parse(text);
}

function printSection(title: string, value: unknown): void {
	console.log(`\n=== ${title} ===`);
	if (typeof value === "string") {
		console.log(value);
		return;
	}
	console.log(JSON.stringify(value, null, 2));
}

function isQuotaLikeError(stderr: string): boolean {
	const text = stderr.toLowerCase();
	return (
		text.includes("quota") ||
		text.includes("429") ||
		text.includes("rate limit") ||
		text.includes("terminalquotaerror")
	);
}

function printCliFailureGuidance(stderr: string): void {
	if (isQuotaLikeError(stderr)) {
		console.error("\n=== run_query Guidance ===");
		console.error("Gemini CLI reached the API, but the request failed due to quota/rate limits.");
		console.error("Try these steps:");
		console.error("1) Use a lighter model: export GEMINI_MODEL=gemini-2.5-flash");
		console.error("2) Reduce request size: --tokenBudget 1500 --maxHops 1");
		console.error("3) Check usage/quota and billing in AI Studio/Google Cloud");
		console.error("4) For demos, run with --dryRun true while waiting for reset");
		return;
	}

	if (stderr.toLowerCase().includes("auth") || stderr.toLowerCase().includes("api key")) {
		console.error("\n=== run_query Guidance ===");
		console.error("Gemini CLI auth is not configured.");
		console.error("Set GEMINI_API_KEY and retry, for example:");
		console.error("export GEMINI_API_KEY=your_key_here");
	}
}

function summarizeCliError(stderr: string): string {
	const text = stderr.toLowerCase();
	if (text.includes("api_key_invalid") || text.includes("api key not valid")) {
		return "API key is invalid. Update GEMINI_API_KEY and retry.";
	}

	if (isQuotaLikeError(stderr)) {
		return "Quota or rate-limit reached. Try a lighter model, lower token budget, or retry later.";
	}

	if (text.includes("unavailable") || text.includes("503")) {
		return "Model temporarily unavailable (503). Retry after a short delay.";
	}

	return "Gemini CLI request failed. Check cli.stderr with --verbose mode if needed.";
}

function sanitizeRunQueryForDisplay(result: unknown): unknown {
	const parsed = result as {
		plan?: unknown;
		inputTokensEstimate?: number;
		cli?: { exitCode?: number; durationMs?: number; stdout?: string; stderr?: string };
	};

	if (!parsed?.cli || parsed.cli.exitCode === 0) {
		return result;
	}

	return {
		...parsed,
		cli: {
			exitCode: parsed.cli.exitCode,
			durationMs: parsed.cli.durationMs,
			stdout: parsed.cli.stdout ?? "",
			stderr: "[redacted - run_query failure summary printed below]"
		},
		cliErrorSummary: summarizeCliError(parsed.cli.stderr ?? "")
	};
}

async function main(): Promise<void> {
	const repoPath = parseArg("repoPath", process.cwd())!;
	const query = parseArg("query", "How does planContext choose files under token budget?")!;
	const tokenBudget = parseNumberArg("tokenBudget", 4000);
	const maxHops = parseNumberArg("maxHops", 2);
	const dryRun = parseBooleanArg("dryRun", true);
	const model = parseArg("model");

	const proc = spawnMcpServer();
	proc.stderr.on("data", (chunk: Buffer) => {
		const text = chunk.toString("utf8").trim();
		if (text) {
			console.error(text);
		}
	});

	const client = new StdioJsonRpcClient(proc);

	try {
		printSection("Demo Input", { repoPath, query, tokenBudget, maxHops, dryRun, model: model ?? null });

		const initialize = await client.sendRequest("initialize", {
			protocolVersion: "2024-11-05",
			capabilities: {},
			clientInfo: { name: "demo-runner", version: "0.1.0" }
		});
		if (initialize.error) {
			throw new Error(`initialize failed: ${initialize.error.message}`);
		}
		printSection("Initialize Result", initialize.result);

		client.sendNotification("notifications/initialized", {});

		const toolList = await client.sendRequest("tools/list", {});
		if (toolList.error) {
			throw new Error(`tools/list failed: ${toolList.error.message}`);
		}
		printSection("Available Tools", toolList.result);

		const planContextResult = await client.sendRequest("tools/call", {
			name: "plan_context",
			arguments: {
				repoPath,
				query,
				tokenBudget,
				maxHops
			}
		}, 30000);
		if (planContextResult.error) {
			throw new Error(`plan_context failed: ${planContextResult.error.message}`);
		}

		const plan = parseToolText(planContextResult.result);
		printSection("plan_context Result", plan);

		const runQueryResult = await client.sendRequest("tools/call", {
			name: "run_query",
			arguments: {
				repoPath,
				query,
				tokenBudget,
				maxHops,
				dryRun,
				model
			}
		}, 120000);
		if (runQueryResult.error) {
			throw new Error(`run_query failed: ${runQueryResult.error.message}`);
		}

		const runQuery = parseToolText(runQueryResult.result);
		const runQueryDisplay = sanitizeRunQueryForDisplay(runQuery);
		printSection("run_query Result", runQueryDisplay);

		const cli = (runQuery as { cli?: { exitCode?: number; stderr?: string } } | null)?.cli;
		if (cli?.exitCode && cli.exitCode !== 0) {
			printCliFailureGuidance(cli.stderr ?? "");
		}
	} finally {
		proc.kill("SIGTERM");
	}
}

void main().catch((error) => {
	const message = error instanceof Error ? error.message : String(error);
	console.error(`Demo failed: ${message}`);
	process.exitCode = 1;
});
