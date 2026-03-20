import path from "node:path";
import { Node, Project, ScriptTarget, SourceFile, SyntaxKind } from "ts-morph";
import { discoverSourceFiles } from "../ingest/discoverFiles";
import { ExportSymbol, ImportSymbol, SkeletonRecord, SourceLanguage } from "../types";
import { getJsDocSummary, normalizeSignature } from "./signature";

function lineColForNode(node: Node): { line: number; col: number } {
  const source = node.getSourceFile();
  const lc = source.getLineAndColumnAtPos(node.getStartLinePos());
  return { line: lc.line, col: lc.column };
}

function hasDefaultModifier(node: Node): boolean {
  return Node.isModifierable(node) && node.hasModifier(SyntaxKind.DefaultKeyword);
}

function detectLanguage(filePath: string): SourceLanguage {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".ts") return "ts";
  if (ext === ".tsx") return "tsx";
  if (ext === ".jsx") return "jsx";
  return "js";
}

function kindFromNode(node: Node): ExportSymbol["kind"] | undefined {
  if (Node.isFunctionDeclaration(node)) return "function";
  if (Node.isClassDeclaration(node)) return "class";
  if (Node.isInterfaceDeclaration(node)) return "interface";
  if (Node.isTypeAliasDeclaration(node)) return "type";
  if (Node.isEnumDeclaration(node)) return "enum";
  if (Node.isVariableDeclaration(node)) return "const";
  if (Node.isVariableStatement(node)) return "const";
  return undefined;
}

function declarationName(node: Node): string | undefined {
  if (Node.isFunctionDeclaration(node) || Node.isClassDeclaration(node)) {
    return node.getName() ?? (hasDefaultModifier(node) ? "default" : undefined);
  }

  if (Node.isInterfaceDeclaration(node) || Node.isTypeAliasDeclaration(node) || Node.isEnumDeclaration(node)) {
    return node.getName();
  }

  if (Node.isVariableDeclaration(node)) {
    return node.getName();
  }

  if (Node.isVariableStatement(node)) {
    const decl = node.getDeclarations()[0];
    return decl?.getName();
  }

  return undefined;
}

function membersForNode(node: Node): string[] | undefined {
  if (Node.isClassDeclaration(node)) {
    const members = node.getMembers().map((m) => m.getKindName());
    return members.length > 0 ? members : undefined;
  }

  if (Node.isInterfaceDeclaration(node)) {
    const members = node.getMembers().map((m) => m.getText().split("\n")[0].trim());
    return members.length > 0 ? members : undefined;
  }

  return undefined;
}

function signatureForNode(node: Node): string | undefined {
  if (Node.isFunctionDeclaration(node)) {
    const name = node.getName() ?? (hasDefaultModifier(node) ? "default" : "anonymous");
    const typeParams = node.getTypeParameters().map((t) => t.getText()).join(", ");
    const typeParamsText = typeParams ? `<${typeParams}>` : "";
    const params = node.getParameters().map((p) => p.getText()).join(", ");
    const returnTypeText = node.getReturnTypeNode()?.getText();
    const asyncPrefix = node.isAsync() ? "async " : "";
    const generatorMark = node.isGenerator() ? "*" : "";
    const returnSuffix = returnTypeText ? `: ${returnTypeText}` : "";

    return normalizeSignature(
      `${asyncPrefix}function${generatorMark} ${name}${typeParamsText}(${params})${returnSuffix}`
    );
  }

  if (Node.isClassDeclaration(node)) {
    if (!node.getName() && hasDefaultModifier(node)) {
      return normalizeSignature("class default");
    }

    const firstLine = node.getText(false).split("\n")[0];
    return normalizeSignature(firstLine);
  }

  if (Node.isInterfaceDeclaration(node) || Node.isTypeAliasDeclaration(node)) {
    const firstLine = node.getText(false).split("\n")[0];
    return normalizeSignature(firstLine);
  }

  if (Node.isEnumDeclaration(node)) {
    return normalizeSignature(`enum ${node.getName() ?? "anonymous"}`);
  }

  if (Node.isVariableDeclaration(node)) {
    const typeText = node.getTypeNode()?.getText();
    if (typeText) {
      return normalizeSignature(`const ${node.getName()}: ${typeText}`);
    }
    return normalizeSignature(`const ${node.getName()}`);
  }

  if (Node.isVariableStatement(node)) {
    const decl = node.getDeclarations()[0];
    if (!decl) {
      return undefined;
    }
    return signatureForNode(decl);
  }

  return undefined;
}

function toExportSymbol(node: Node): ExportSymbol | undefined {
  const kind = kindFromNode(node);
  const name = declarationName(node);
  if (!kind || !name) {
    return undefined;
  }

  return {
    name,
    kind,
    signature: signatureForNode(node),
    doc: getJsDocSummary(node),
    members: membersForNode(node),
    location: lineColForNode(node)
  };
}

function toExportSymbolFromExportDeclaration(node: Node): ExportSymbol[] {
  if (!Node.isExportDeclaration(node)) {
    return [];
  }

  const source = node.getModuleSpecifierValue();
  if (!source) {
    return [];
  }

  const symbols: ExportSymbol[] = [];
  const named = node.getNamedExports();

  if (named.length > 0) {
    for (const spec of named) {
      const exportedName = spec.getAliasNode()?.getText() ?? spec.getNameNode().getText();
      const originalName = spec.getNameNode().getText();

      symbols.push({
        name: exportedName,
        kind: "const",
        signature: normalizeSignature(`re-export ${originalName} from '${source}'`),
        doc: getJsDocSummary(spec),
        location: lineColForNode(spec)
      });
    }

    return symbols;
  }

  const namespaceExport = node.getNamespaceExport();
  if (namespaceExport) {
    symbols.push({
      name: namespaceExport.getName(),
      kind: "const",
      signature: normalizeSignature(`re-export namespace from '${source}'`),
      doc: getJsDocSummary(node),
      location: lineColForNode(node)
    });
    return symbols;
  }

  symbols.push({
    name: "*",
    kind: "const",
    signature: normalizeSignature(`re-export * from '${source}'`),
    doc: getJsDocSummary(node),
    location: lineColForNode(node)
  });

  return symbols;
}

function toExportSymbolFromExportAssignment(node: Node): ExportSymbol | undefined {
  if (!Node.isExportAssignment(node) || node.isExportEquals()) {
    return undefined;
  }

  const expression = node.getExpression()?.getText().split("\n")[0]?.trim();
  const signature = expression ? `export default ${expression}` : "export default";

  return {
    name: "default",
    kind: "const",
    signature: normalizeSignature(signature),
    doc: getJsDocSummary(node),
    location: lineColForNode(node)
  };
}

function collectImports(sourceFile: SourceFile): ImportSymbol[] {
  return sourceFile.getImportDeclarations().map((imp) => {
    const names: string[] = [];
    const defaultImport = imp.getDefaultImport();
    if (defaultImport) {
      names.push(defaultImport.getText());
    }

    for (const n of imp.getNamedImports()) {
      names.push(n.getName());
    }

    if (imp.getNamespaceImport()) {
      names.push(imp.getNamespaceImport()!.getText());
    }

    return {
      source: imp.getModuleSpecifierValue(),
      names
    };
  });
}

function collectExports(sourceFile: SourceFile): ExportSymbol[] {
  const symbols: ExportSymbol[] = [];

  for (const decl of sourceFile.getFunctions()) {
    if (decl.isExported()) {
      const out = toExportSymbol(decl);
      if (out) symbols.push(out);
    }
  }

  for (const decl of sourceFile.getClasses()) {
    if (decl.isExported()) {
      const out = toExportSymbol(decl);
      if (out) symbols.push(out);
    }
  }

  for (const decl of sourceFile.getInterfaces()) {
    if (decl.isExported()) {
      const out = toExportSymbol(decl);
      if (out) symbols.push(out);
    }
  }

  for (const decl of sourceFile.getTypeAliases()) {
    if (decl.isExported()) {
      const out = toExportSymbol(decl);
      if (out) symbols.push(out);
    }
  }

  for (const decl of sourceFile.getEnums()) {
    if (decl.isExported()) {
      const out = toExportSymbol(decl);
      if (out) symbols.push(out);
    }
  }

  for (const decl of sourceFile.getVariableStatements()) {
    if (decl.isExported()) {
      for (const v of decl.getDeclarations()) {
        const out = toExportSymbol(v);
        if (out) symbols.push(out);
      }
    }
  }

  for (const decl of sourceFile.getExportDeclarations()) {
    symbols.push(...toExportSymbolFromExportDeclaration(decl));
  }

  for (const decl of sourceFile.getExportAssignments()) {
    const out = toExportSymbolFromExportAssignment(decl);
    if (out) {
      symbols.push(out);
    }
  }

  return symbols;
}

function getModuleDoc(sourceFile: SourceFile): string | undefined {
  const firstStatement = sourceFile.getStatements()[0];
  if (!firstStatement) {
    return undefined;
  }

  const comments = firstStatement.getLeadingCommentRanges();
  for (const comment of comments) {
    const text = comment.getText();
    if (!text.startsWith("/**")) {
      continue;
    }

    const cleaned = text
      .replace(/^\/\*\*/, "")
      .replace(/\*\/$/, "")
      .split("\n")
      .map((line) => line.replace(/^\s*\*\s?/, "").trim())
      .filter(Boolean);

    if (cleaned.length > 0) {
      return cleaned[0];
    }
  }

  return undefined;
}

export function extractSkeletonForFiles(filePaths: string[], projectRoot: string): SkeletonRecord[] {
  const project = new Project({
    skipAddingFilesFromTsConfig: true,
    compilerOptions: {
      allowJs: true,
      target: ScriptTarget.ES2022
    }
  });

  const sourceFiles = filePaths.map((fp) => project.addSourceFileAtPath(fp));

  return sourceFiles.map((sourceFile) => ({
    filePath: sourceFile.getFilePath(),
    language: detectLanguage(sourceFile.getFilePath()),
    moduleDoc: getModuleDoc(sourceFile),
    exports: collectExports(sourceFile),
    imports: collectImports(sourceFile)
  })).map((record) => ({
    ...record,
    filePath: path.relative(projectRoot, record.filePath).replaceAll("\\", "/")
  }));
}

export function extractSkeletonForRepo(repoPath: string): SkeletonRecord[] {
  const files = discoverSourceFiles(repoPath);
  return extractSkeletonForFiles(files, repoPath);
}
