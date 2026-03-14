import fs from "node:fs";

export function readText(filePath: string): string {
  return fs.readFileSync(filePath, "utf8");
}

export function safeReadText(filePath: string): string {
  try {
    return fs.readFileSync(filePath, "utf8");
  } catch {
    return "";
  }
}
