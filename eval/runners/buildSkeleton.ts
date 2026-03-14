import path from "node:path";
import { extractSkeletonForRepo } from "../../core/skeleton/extractor";
import { ensureDir, parseArg, writeJson } from "./common";

const repoPath = process.cwd();
const outDir = parseArg("out", "artifacts/skeleton")!;
const outputName = parseArg("name", "skeleton.json")!;

const skeleton = extractSkeletonForRepo(repoPath);
const absoluteOutDir = path.join(repoPath, outDir);
ensureDir(absoluteOutDir);
const outFile = path.join(absoluteOutDir, outputName);

writeJson(outFile, {
  generatedAt: new Date().toISOString(),
  repoPath,
  files: skeleton.length,
  skeleton
});

console.log(`Wrote skeleton: ${path.relative(repoPath, outFile)}`);
console.log(`Records: ${skeleton.length}`);
