import { readContract } from './contracts.js';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { hashNormalizedText, type CodeAnchor } from '../../core/src/index.js';

export interface AstSymbolInfo {
  name: string;
  kind: 'function' | 'class' | 'interface' | 'type' | 'variable' | 'method';
  contentHash: string;
}

const TS_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs']);

/**
 * Parse a JS/TS file using TypeScript Compiler API and extract top-level/class symbols with normalized body hashes.
 */
export function extractSymbolsFromFile(absFilePath: string): AstSymbolInfo[] {
  if (!fs.existsSync(absFilePath)) return [];
  const ext = path.extname(absFilePath).toLowerCase();
  if (!TS_EXTS.has(ext)) return [];

  const sourceText = fs.readFileSync(absFilePath, 'utf8');
  const scriptKind =
    ext === '.tsx'
      ? ts.ScriptKind.TSX
      : ext === '.jsx'
        ? ts.ScriptKind.JSX
        : ext === '.ts'
          ? ts.ScriptKind.TS
          : ts.ScriptKind.JS;

  const sf = ts.createSourceFile(absFilePath, sourceText, ts.ScriptTarget.Latest, true, scriptKind);
  const symbols: AstSymbolInfo[] = [];

  const visit = (node: ts.Node) => {
    if (ts.isFunctionDeclaration(node) && node.name) {
      symbols.push({
        name: node.name.text,
        kind: 'function',
        contentHash: hashNormalizedText(node.getText(sf)),
      });
    } else if (ts.isClassDeclaration(node) && node.name) {
      const className = node.name.text;
      symbols.push({
        name: className,
        kind: 'class',
        contentHash: hashNormalizedText(node.getText(sf)),
      });
      for (const member of node.members) {
        if (ts.isMethodDeclaration(member) && ts.isIdentifier(member.name)) {
          symbols.push({
            name: `${className}.${member.name.text}`,
            kind: 'method',
            contentHash: hashNormalizedText(member.getText(sf)),
          });
        }
      }
    } else if (ts.isInterfaceDeclaration(node)) {
      symbols.push({
        name: node.name.text,
        kind: 'interface',
        contentHash: hashNormalizedText(node.getText(sf)),
      });
    } else if (ts.isTypeAliasDeclaration(node)) {
      symbols.push({
        name: node.name.text,
        kind: 'type',
        contentHash: hashNormalizedText(node.getText(sf)),
      });
    } else if (ts.isVariableStatement(node)) {
      for (const decl of node.declarationList.declarations) {
        if (ts.isIdentifier(decl.name)) {
          symbols.push({
            name: decl.name.text,
            kind: 'variable',
            contentHash: hashNormalizedText(decl.getText(sf)),
          });
        }
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sf);
  return symbols;
}

export function buildDependencyAnchors(
  projectRoot: string,
  hintText: string,
  maxDeps = 2,
): CodeAnchor[] {
  const pkgPath = path.join(projectRoot, 'package.json');
  if (!fs.existsSync(pkgPath)) return [];
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const allDeps: Record<string, string> = {
      ...(pkg.dependencies ?? {}),
      ...(pkg.devDependencies ?? {}),
    };
    const lower = hintText.toLowerCase();
    const anchors: CodeAnchor[] = [];
    for (const [depName, version] of Object.entries(allDeps)) {
      if (anchors.length >= maxDeps) break;
      if (depName.length < 3) continue;
      const escaped = depName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`(?<![a-z0-9@/-])${escaped}(?![a-z0-9-])`, 'i').test(lower)) {
        anchors.push({
          kind: 'dependency',
          filePath: 'package.json',
          dependency: depName,
          contentHash: hashNormalizedText(`${depName}@${version}`),
        });
      }
    }
    return anchors;
  } catch {
    return [];
  }
}

export function buildAnchorsForSkill(
  projectRoot: string,
  touchedFiles: string[],
  hintText = '',
  maxAnchors = 4,
): CodeAnchor[] {
  const anchors: CodeAnchor[] = [];
  const lowerHint = hintText.toLowerCase();

  for (const rel of touchedFiles) {
    if (anchors.length >= maxAnchors) break;
    const abs = path.isAbsolute(rel) ? rel : path.join(projectRoot, rel);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue;

    const relNorm = path.relative(projectRoot, abs).replace(/\\/g, '/');
    const symbols = extractSymbolsFromFile(abs);
    if (symbols.length > 0) {
      const matched =
        symbols.find((s) => lowerHint.includes(s.name.toLowerCase())) ??
        symbols.find((s) => s.kind === 'function' || s.kind === 'class') ??
        symbols[0];
      anchors.push({
        kind: 'symbol',
        filePath: relNorm,
        symbol: matched.name,
        contract: readContract(projectRoot, abs, matched.name),
        contentHash: matched.contentHash,
      });
    } else {
      const content = fs.readFileSync(abs, 'utf8');
      anchors.push({
        kind: 'file',
        filePath: relNorm,
        contentHash: hashNormalizedText(content),
      });
    }
  }

  if (anchors.length < maxAnchors && hintText) {
    const depAnchors = buildDependencyAnchors(projectRoot, hintText, maxAnchors - anchors.length);
    anchors.push(...depAnchors);
  }

  return anchors;
}

function splitCamelTokens(name: string): Set<string> {
  const parts = name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);
  return new Set(parts);
}

/**
 * When a symbol is missing, suggest the most likely renamed symbol in the same file
 * by combining content hash match and camelCase token Jaccard similarity.
 */
export function findBestSymbolRename(
  missingSymbol: string,
  oldHash: string,
  currentSymbols: AstSymbolInfo[],
): string | undefined {
  const exactHashMatch = currentSymbols.find((s) => s.contentHash === oldHash);
  if (exactHashMatch) return exactHashMatch.name;

  const targetTokens = splitCamelTokens(missingSymbol);
  if (targetTokens.size === 0) return undefined;

  let bestName: string | undefined;
  let bestScore = 0;

  for (const sym of currentSymbols) {
    const candTokens = splitCamelTokens(sym.name);
    let inter = 0;
    for (const t of targetTokens) {
      if (candTokens.has(t)) inter += 1;
    }
    const union = targetTokens.size + candTokens.size - inter;
    const jaccard = union > 0 ? inter / union : 0;
    if (jaccard >= 0.45 && jaccard > bestScore) {
      bestScore = jaccard;
      bestName = sym.name;
    }
  }

  return bestName;
}
