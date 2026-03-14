import fs from "node:fs";
import path from "node:path";

const SUPPORTED_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx"]);

function shouldSkipDir(dirName: string): boolean {
  return dirName === "node_modules" || dirName === ".git" || dirName === "dist" || dirName === "artifacts";
}

export function discoverSourceFiles(repoPath: string): string[] {
  const output: string[] = [];

  function walk(current: string): void {
    const entries = fs.readdirSync(current, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (!shouldSkipDir(entry.name)) {
          walk(fullPath);
        }
        continue;
      }

      const ext = path.extname(entry.name);
      if (SUPPORTED_EXTENSIONS.has(ext)) {
        output.push(fullPath);
      }
    }
  }

  walk(repoPath);
  output.sort();
  return output;
}
