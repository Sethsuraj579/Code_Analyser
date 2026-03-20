import { describe, expect, it } from "vitest";
import { planContext } from "../../core/selector/planContext";
import { SkeletonRecord } from "../../core/types";

function skeletonFixture(): SkeletonRecord[] {
  return [
    {
      filePath: "src/a.ts",
      language: "ts",
      exports: [
        {
          name: "findUser",
          kind: "function",
          signature: "export function findUser(id: string): User",
          location: { line: 1, col: 1 }
        }
      ],
      imports: [{ source: "./b", names: ["queryDb"] }]
    },
    {
      filePath: "src/b.ts",
      language: "ts",
      exports: [
        {
          name: "queryDb",
          kind: "function",
          signature: "export function queryDb(q: string): Row[]",
          location: { line: 1, col: 1 }
        }
      ],
      imports: []
    },
    {
      filePath: "src/mongo.ts",
      language: "ts",
      exports: [
        {
          name: "aggregateMessages",
          kind: "function",
          signature: "export function aggregateMessages(pipeline: object[]): Promise<Message[]>",
          location: { line: 1, col: 1 }
        }
      ],
      imports: []
    }
  ];
}

describe("planContext", () => {
  it("selects entry symbol file and dependency within hop budget", () => {
    const plan = planContext({
      query: "how does findUser query the database",
      skeleton: skeletonFixture(),
      tokenBudget: 3000,
      maxHops: 2
    });

    expect(plan.entrySymbols.some((s) => s.symbol === "findUser")).toBe(true);
    expect(plan.selectedFiles).toContain("src/a.ts");
    expect(plan.selectedFiles).toContain("src/b.ts");
    expect(plan.reasonsByFile["src/a.ts"]).toContain("entry symbol match");
  });

  it("uses query aliases to match domain terms like database -> db", () => {
    const plan = planContext({
      query: "show database query function",
      skeleton: skeletonFixture(),
      tokenBudget: 3000,
      maxHops: 2
    });

    expect(plan.entrySymbols.some((s) => s.symbol === "queryDb")).toBe(true);
    expect(plan.selectedFiles).toContain("src/b.ts");
  });

  it("uses mongodb aliases to match aggregate/pipeline database questions", () => {
    const plan = planContext({
      query: "show mongodb aggregation pipeline for message collection",
      skeleton: skeletonFixture(),
      tokenBudget: 3000,
      maxHops: 2
    });

    expect(plan.entrySymbols.some((s) => s.symbol === "aggregateMessages")).toBe(true);
    expect(plan.selectedFiles).toContain("src/mongo.ts");
  });

  it("falls back to first file when no query symbol matches", () => {
    const plan = planContext({
      query: "unrelated words",
      skeleton: skeletonFixture(),
      tokenBudget: 3000,
      maxHops: 1
    });

    expect(plan.entrySymbols.length).toBe(0);
    expect(plan.selectedFiles[0]).toBe("src/a.ts");
  });
});
