import fs from "node:fs";
import path from "node:path";

const SUPPORTED_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx"]);

function shouldSkipDir(dirName: string): boolean {
  return dirName === "node_modules" || dirName === ".git" || dirName === "dist" || dirName === "artifacts";
}

function isNestedGitRepo(dirPath: string, repoPath: string): boolean {
  if (dirPath === repoPath) {
    return false;
  }

  return fs.existsSync(path.join(dirPath, ".git"));
}

export function discoverSourceFiles(repoPath: string): string[] {
  const output: string[] = [];
  const normalizedRepoPath = path.resolve(repoPath);

  function walk(current: string): void {
    const entries = fs.readdirSync(current, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (!shouldSkipDir(entry.name) && !isNestedGitRepo(fullPath, normalizedRepoPath)) {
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
