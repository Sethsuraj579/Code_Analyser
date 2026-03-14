# Demo Notes (for mentor call)

I kept this simple so I can follow it quickly during a demo.

## What I can show right now
- semantic skeleton extraction is working
- context planning under token budget is working
- MCP tool flow works (`initialize -> tools/list -> plan_context -> run_query`)
- real Gemini call works when quota is available

## Setup I run in a fresh terminal

```bash
npm install
export GEMINI_CLI_CMD="$PWD/node_modules/.bin/gemini"
export GEMINI_API_KEY="YOUR_API_KEY"
# optional if I want to force model
# export GEMINI_MODEL="gemini-2.5-flash"
```

## Quick check (daily use)

```bash
npm run verify:quick
```

This is enough for me to know code + tests are healthy.

## Full check (before presenting)

```bash
npm run verify:all
```

This one runs benchmarks + demo, so it takes longer.

## Main live command I use in demo

```bash
npm run demo:mcp -- --dryRun false --tokenBudget 1500 --maxHops 1
```

Fallback if quota is exhausted:

```bash
npm run demo:mcp -- --dryRun true --tokenBudget 1500 --maxHops 1
```

## Files I open while explaining
- `core/skeleton/extractor.ts`
- `core/selector/planContext.ts`
- `mcp-server/src/index.ts`
- `eval/reports/skeleton-benchmark-report.json`
- `artifacts/skeleton/skeleton.json`

## Short talk track (my version)
1. Sending full repo to model is expensive and noisy.
2. So I extract only API-shape info (exports, signatures, docs, imports).
3. Then I pick relevant files using query match + dependency hops + token budget.
4. Then I expose this through MCP tools.
5. Benchmark report shows token reduction.

## If something fails during live demo
- Quota error (429): reduce `tokenBudget`, reduce `maxHops`, switch model, or wait reset.
- Auth error: check `GEMINI_API_KEY`.
- If I need guaranteed output during meeting: use `--dryRun true`.

## Next thing to do for GSoC
Run same pipeline on Rocket.Chat-specific tasks (10-20 real tasks), then report:
1. token reduction
2. success quality
3. where it fails and fallback plan
