import path from "node:path";
import ts from "typescript";

interface SymbolMatch {
  readonly position: number;
  readonly isDeclaration: boolean;
}

function matchesName(node: ts.Identifier | ts.PrivateIdentifier, source: ts.SourceFile, query: string, position: number): boolean {
  // Existing callers can pass a code fragment starting at an identifier, such as "multiply(3".
  return node.text === query || (query.length >= node.end - position && source.text.startsWith(query, position));
}

function symbolAt(checker: ts.TypeChecker, node: ts.Identifier | ts.PrivateIdentifier): ts.Symbol | undefined {
  if (ts.isShorthandPropertyAssignment(node.parent) && node.parent.name === node) return checker.getShorthandAssignmentValueSymbol(node.parent);
  const symbol = checker.getSymbolAtLocation(node);
  if (!(symbol && (symbol.flags & ts.SymbolFlags.Alias))) return symbol;
  const aliased = checker.getAliasedSymbol(symbol);
  return aliased.declarations?.length ? aliased : symbol;
}

export function resolveSymbolOffset(source: ts.SourceFile, checker: ts.TypeChecker, requested: string | undefined): number {
  const query = requested?.trim() ?? "";
  if (!query) throw new Error("Provide line (and optional column) or symbol name");
  const matches = new Map<ts.Symbol, SymbolMatch>();
  function record(node: ts.Identifier | ts.PrivateIdentifier): void {
    const position = node.getStart(source);
    if (!matchesName(node, source, query, position)) return;
    const binding = symbolAt(checker, node);
    if (!binding) return;
    const isDeclaration = binding.declarations?.some(declaration => ts.getNameOfDeclaration(declaration) === node) ?? false;
    const previous = matches.get(binding);
    if (!previous || (isDeclaration && !previous.isDeclaration)) matches.set(binding, { position, isDeclaration });
  }
  function visit(node: ts.Node): void {
    if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) record(node);
    ts.forEachChild(node, visit);
  }
  visit(source);
  if (matches.size === 0) throw new Error(`Symbol '${query}' not found in ${path.basename(source.fileName)}`);
  if (matches.size > 1) {
    const positions = Array.from(matches.values()).slice(0, 6).map(({ position }) => {
      const { line, character } = source.getLineAndCharacterOfPosition(position);
      return `${line + 1}:${character + 1}`;
    });
    throw new Error(`Symbol '${query}' is ambiguous in ${path.basename(source.fileName)}. Provide line and column (${positions.join(", ")}).`);
  }
  return matches.values().next().value!.position;
}
