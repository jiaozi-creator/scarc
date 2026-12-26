import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

type Snapshot = { program: ts.Program; stamps: Map<string, string> };
const cache = new Map<string, Snapshot>();

function stamp(name: string) {
  const stat = fs.statSync(name, { throwIfNoEntry: false });
  return stat ? stat.mtimeMs + ':' + stat.ctimeMs + ':' + stat.size : '';
}

function programFor(root: string, file: string) {
  const configPath = path.join(root, 'tsconfig.json');
  const prev = cache.get(root);
  if (prev?.program.getSourceFile(file) && [...prev.stamps].every(([f, t]) => stamp(f) === t))
    return prev.program;
  let options: ts.CompilerOptions = { strict: true, target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext };
  if (fs.existsSync(configPath)) {
    const cfg = ts.readConfigFile(configPath, ts.sys.readFile);
    if (cfg.error) throw new Error('Unreadable tsconfig');
    options = ts.parseJsonConfigFileContent(cfg.config, ts.sys, root).options;
  }
  const roots = new Set([file]);
  if (prev && prev.program.getRootFileNames().length < 100)
    for (const f of prev.program.getRootFileNames()) roots.add(f);
  const program = ts.createProgram({ rootNames: [...roots],
    options: { ...options, allowJs: true, noEmit: true, skipLibCheck: true },
    oldProgram: prev?.program });
  const stamps = new Map([configPath, ...program.getSourceFiles().map(s => s.fileName)].map(f => [f, stamp(f)]));
  if (cache.size >= 4) cache.delete(cache.keys().next().value!);
  cache.set(root, { program, stamps });
  return program;
}

// Resolve inferred returns and imported object fields instead of comparing only source text.
export function readContract(root: string, file: string, name: string): string | undefined {
  try {
    const program = programFor(path.resolve(root), path.resolve(file));
    const source = program.getSourceFile(path.resolve(file));
    if (!source) return;
    const checker = program.getTypeChecker();
    let found: ts.Identifier | undefined;
    function visit(node: ts.Node) {
      if (found) return;
      if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) ||
          ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) ||
          ts.isVariableDeclaration(node) || ts.isMethodDeclaration(node)) && node.name && ts.isIdentifier(node.name)) {
        const key = ts.isMethodDeclaration(node) && ts.isClassDeclaration(node.parent)
          ? node.parent.name?.text + '.' + node.name.text : node.name.text;
        if (key === name) found = node.name;
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
    if (!found) return;
    const location: ts.Identifier = found;
    const symbol = checker.getSymbolAtLocation(location);
    if (!symbol) return;
    const flags = ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope;
    function shape(t: ts.Type, depth: number): string {
      const label = checker.typeToString(t, location, flags);
      if (depth >= 2 || !(t.flags & ts.TypeFlags.Object)) return label;
      if (checker.isArrayType(t) || checker.isTupleType(t)) return label;
      const signatures = t.getCallSignatures().map(sig => {
        const params = sig.parameters.map(p => shape(checker.getTypeOfSymbolAtLocation(p, location), depth + 1));
        return checker.signatureToString(sig, location, flags) + ' [' + params.join(', ') + '] => ' +
          shape(sig.getReturnType(), depth + 1);
      });
      if (signatures.length) return signatures.join(' | ');
      const fields = checker.getPropertiesOfType(t).filter(p => p.declarations?.some(d =>
        !program.isSourceFileDefaultLibrary(d.getSourceFile()))).map(p =>
        p.name + (p.flags & ts.SymbolFlags.Optional ? '?' : '') + ':' +
        shape(checker.getTypeOfSymbolAtLocation(p, location), depth + 1)).sort();
      return fields.length ? label + '{' + fields.join(', ') + '}' : label;
    }
    const type = symbol.flags & ts.SymbolFlags.Type ? checker.getDeclaredTypeOfSymbol(symbol)
      : checker.getTypeOfSymbolAtLocation(symbol, location);
    return shape(type, 0);
  } catch {
    return undefined;
  }
}
