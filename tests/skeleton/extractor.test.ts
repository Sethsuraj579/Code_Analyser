import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { extractSkeletonForFiles } from "../../core/skeleton/extractor";

const tempDirs: string[] = [];

function makeTempRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "skeleton-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0, tempDirs.length)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("extractSkeletonForFiles", () => {
  it("extracts exports, signatures, imports, and doc summary", () => {
    const repo = makeTempRepo();
    const srcDir = path.join(repo, "src");
    fs.mkdirSync(srcDir, { recursive: true });

    const depPath = path.join(srcDir, "dep.ts");
    fs.writeFileSync(depPath, "export const version = '1.0.0';\n", "utf8");

    const mainPath = path.join(srcDir, "main.ts");
    fs.writeFileSync(
      mainPath,
      [
        "import { version } from './dep';",
        "/** Finds a user by id. */",
        "export function findUser(id: string): string {",
        "  return `${id}:${version}`;",
        "}",
        "",
        "export const STATUS: string = 'ok';"
      ].join("\n"),
      "utf8"
    );

    const records = extractSkeletonForFiles([mainPath, depPath], repo);
    const main = records.find((r) => r.filePath === "src/main.ts");

    expect(main).toBeDefined();
    expect(main?.imports.length).toBe(1);
    expect(main?.imports[0].source).toBe("./dep");

    const fn = main?.exports.find((e) => e.name === "findUser");
    expect(fn).toBeDefined();
    expect(fn?.kind).toBe("function");
    expect(fn?.signature).toBe("function findUser(id: string): string");
    expect(fn?.signature).not.toContain("return");
    expect(fn?.signature).not.toContain("{");
    expect(fn?.doc).toContain("Finds a user by id.");

    const constant = main?.exports.find((e) => e.name === "STATUS");
    expect(constant).toBeDefined();
    expect(constant?.kind).toBe("const");
  });

  it("captures default exports, re-exports, and multiple exported declarations", () => {
    const repo = makeTempRepo();
    const srcDir = path.join(repo, "src");
    fs.mkdirSync(srcDir, { recursive: true });

    const depPath = path.join(srcDir, "dep.ts");
    fs.writeFileSync(
      depPath,
      [
        "export const foo = 1;",
        "export const bar = 2;"
      ].join("\n"),
      "utf8"
    );

    const mainPath = path.join(srcDir, "main.ts");
    fs.writeFileSync(
      mainPath,
      [
        "export default function (id: number): number {",
        "  return id;",
        "}",
        "",
        "export const A = 1, B: number = 2;",
        "export { foo as renamedFoo } from './dep';",
        "export * from './dep';"
      ].join("\n"),
      "utf8"
    );

    const records = extractSkeletonForFiles([mainPath, depPath], repo);
    const main = records.find((r) => r.filePath === "src/main.ts");

    expect(main).toBeDefined();

    const names = new Set(main?.exports.map((e) => e.name));
    expect(names.has("default")).toBe(true);
    expect(names.has("A")).toBe(true);
    expect(names.has("B")).toBe(true);
    expect(names.has("renamedFoo")).toBe(true);
    expect(names.has("*")).toBe(true);

    const defaultExport = main?.exports.find((e) => e.name === "default");
    expect(defaultExport?.kind).toBe("function");
    expect(defaultExport?.signature).toContain("function default(id: number): number");

    const reExport = main?.exports.find((e) => e.name === "renamedFoo");
    expect(reExport?.signature).toBe("re-export foo from './dep'");

    const starExport = main?.exports.find((e) => e.name === "*");
    expect(starExport?.signature).toBe("re-export * from './dep'");
  });
});
