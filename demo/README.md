# MCP Demo Guide

This document provides a clear and repeatable demo flow for the semantic skeleton and context planning pipeline.

## Demo Scope

The current demo covers:
- semantic skeleton extraction
- token-budget-aware context planning
- MCP workflow: `initialize -> tools/list -> plan_context -> run_query`
- live Gemini execution when quota and credentials are available

## Prerequisites

Run the following in a fresh terminal:

```bash
npm install
export GEMINI_CLI_CMD="$PWD/node_modules/.bin/gemini"
export GEMINI_API_KEY="YOUR_API_KEY"
# optional
# export GEMINI_MODEL="gemini-2.5-flash"
```

## Validation Commands

Quick daily validation:

```bash
npm run verify:quick
```

Full pre-demo validation:

```bash
npm run verify:all
```

## Live Demo Commands

Primary live run (real model call):

```bash
npm run demo:mcp -- --dryRun false --tokenBudget 1500 --maxHops 1
```

Fallback run (deterministic, no external model call):

```bash
npm run demo:mcp -- --dryRun true --tokenBudget 1500 --maxHops 1
```

## Suggested Files to Present

- `core/skeleton/extractor.ts`
- `core/selector/planContext.ts`
- `mcp-server/src/index.ts`
- `eval/reports/skeleton-benchmark-report.json`
- `artifacts/skeleton/skeleton.json`

## Suggested Talk Track

1. Sending full repositories to LLMs is expensive and noisy.
2. The pipeline extracts semantic skeletons (exports, signatures, docs, imports).
3. Context is selected using query relevance, dependency hops, and token budget.
4. Results are exposed through MCP tools for external agent consumption.
5. Benchmark artifacts demonstrate context reduction and improved focus.

## Troubleshooting During Demo

- `429` or quota-related errors:
	reduce `tokenBudget`, reduce `maxHops`, use a lighter model, or retry after quota reset.
- auth or API key errors:
	verify `GEMINI_API_KEY` is set correctly.
- need guaranteed demo output:
	run with `--dryRun true`.

## Next Steps for GSoC Evaluation

Run the same workflow on Rocket.Chat task sets and report:
1. token reduction vs baseline
2. task outcome quality
3. known failure modes and fallback strategy
