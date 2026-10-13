/**
 * React hook-placement guard.
 *
 * `Minified React error #321` is React's *invalid hook call* invariant, and the
 * only ways to trigger it are: calling a hook outside a component/hook body,
 * calling one from a plain function or a callback, calling one after an early
 * `return`, or calling one from a conditional/loop. Those are all static
 * patterns, so this script checks them with the TypeScript parser instead of
 * waiting for a red error banner in the browser.
 *
 *   bun run verify:hooks
 *
 * Rules (each one is a real runtime failure, not a style preference):
 *   module-scope    hook called at module top level
 *   in-class        hook called from a class method/property
 *   in-callback     hook called from a function passed as an argument
 *                   (useEffect(() => useX()), onClick={() => useX()},
 *                    items.map(() => useX()), promise.then(() => useX()))
 *   plain-function  hook called from a function whose name is not a component
 *                   (`Uppercase`) or a custom hook (`useX`)
 *   after-return    hook called after an early return in the same block
 *   conditional     hook called inside if/for/while/switch/ternary/logical-&&
 */

import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

const ROOT = path.resolve(import.meta.dir, "..");
const SRC = path.join(ROOT, "src");

const HOOK_RE = /^use[A-Z0-9]/;

type Kind =
  | "module-scope"
  | "in-class"
  | "in-callback"
  | "plain-function"
  | "after-return"
  | "conditional";

interface Violation {
  file: string;
  line: number;
  col: number;
  kind: Kind;
  hook: string;
}

type FnKind = "component" | "custom-hook" | "other" | "class" | "callback";

interface FnFrame {
  kind: FnKind;
  name: string | null;
  body: ts.Block | null;
}

function isHookCall(node: ts.Node): string | null {
  if (!ts.isCallExpression(node)) return null;
  const callee = node.expression;
  if (ts.isIdentifier(callee) && HOOK_RE.test(callee.text)) return callee.text;
  if (
    ts.isPropertyAccessExpression(callee) &&
    ts.isIdentifier(callee.name) &&
    HOOK_RE.test(callee.name.text)
  ) {
    return `${callee.expression.getText()}.${callee.name.text}`;
  }
  return null;
}

/** A function passed as an argument to a call — a callback, never a hook body. */
function isArgumentFunction(node: ts.Node): boolean {
  const parent = node.parent;
  return !!parent && ts.isCallExpression(parent) && parent.arguments.includes(node as ts.Expression);
}

/** JSX handler: `onClick={() => { ... }}` is also a callback, not a hook body. */
function isJsxAttributeFunction(node: ts.Node): boolean {
  return !!node.parent && ts.isJsxAttribute(node.parent);
}

function classifyFunction(node: ts.Node, owner: FnFrame | null): FnFrame {
  const named =
    ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node)
      ? node.name?.text ?? null
      : null;

  let name = named;
  if (!name && ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name)) {
    name = node.parent.name.text;
  }
  if (!name && ts.isPropertyAssignment(node.parent)) {
    name = node.parent.name.getText();
  }
  if (!name && (ts.isMethodDeclaration(node) || ts.isMethodSignature(node))) {
    name = node.name.getText();
  }

  let body: ts.Block | null = null;
  if ("body" in node && node.body && ts.isBlock(node.body as ts.Node)) {
    body = node.body as ts.Block;
  }

  if (owner?.kind === "class" || ts.isClassDeclaration(node) || ts.isClassExpression(node)) {
    return { kind: "class", name, body };
  }
  if (isArgumentFunction(node) || isJsxAttributeFunction(node)) {
    return { kind: "callback", name, body };
  }
  if (name && HOOK_RE.test(name)) return { kind: "custom-hook", name, body };
  if (name && /^[A-Z]/.test(name)) return { kind: "component", name, body };
  if (!name) {
    // Anonymous default export / anonymous component passed straight to JSX.
    if (ts.isJsxExpression(node.parent) || ts.isExportAssignment(node.parent)) {
      return { kind: "component", name: null, body };
    }
    return { kind: "component", name: null, body };
  }
  return { kind: "other", name, body };
}

/** Is this construct one that may not run on every render? */
function isConditionalAncestor(node: ts.Node): boolean {
  const parent = node.parent;
  if (!parent) return false;
  return (
    ts.isIfStatement(parent) ||
    ts.isForStatement(parent) ||
    ts.isForInStatement(parent) ||
    ts.isForOfStatement(parent) ||
    ts.isWhileStatement(parent) ||
    ts.isDoStatement(parent) ||
    ts.isSwitchStatement(parent) ||
    ts.isCaseClause(parent) ||
    ts.isConditionalExpression(parent) ||
    (ts.isBinaryExpression(parent) &&
      (parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
        parent.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
        parent.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)) ||
    ts.isTryStatement(parent) ||
    ts.isCatchClause(parent)
  );
}

/** Nearest enclosing function-like node, or null at module scope. */
function functionBoundary(node: ts.Node): ts.Node | null {
  let cur = node.parent;
  while (cur) {
    if (
      ts.isFunctionDeclaration(cur) ||
      ts.isFunctionExpression(cur) ||
      ts.isArrowFunction(cur) ||
      ts.isMethodDeclaration(cur) ||
      ts.isConstructorDeclaration(cur) ||
      ts.isGetAccessorDeclaration(cur) ||
      ts.isSetAccessorDeclaration(cur)
    ) {
      return cur;
    }
    cur = cur.parent;
  }
  return null;
}

/**
 * Is the hook guarded by a construct between it and its function body?
 *
 * Walked through every ancestor (not just the direct parent), because a hook
 * two levels deep inside `if (x) { foo(useBar()) }` is still conditional.
 */
function isConditionalHook(node: ts.Node): boolean {
  const boundary = functionBoundary(node);
  let cur: ts.Node | undefined = node.parent;
  while (cur && cur !== boundary) {
    if (isConditionalAncestor(cur)) return true;
    cur = cur.parent;
  }
  return false;
}

/**
 * Any return (or throw) that can run while this statement executes.
 *
 * Nested functions are skipped on purpose: a `return` inside a `useCallback`
 * body returns from the callback, not from the component, so it must not count
 * as an early exit.
 */
function containsExit(node: ts.Node): boolean {
  if (ts.isReturnStatement(node) || ts.isThrowStatement(node)) return true;
  if (
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isClassDeclaration(node) ||
    ts.isClassExpression(node)
  ) {
    return false;
  }
  let found = false;
  ts.forEachChild(node, (child) => {
    if (!found && containsExit(child)) found = true;
  });
  return found;
}

function checkFile(file: string, violations: Violation[]): void {
  const text = readFileSync(file, "utf8");
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const stack: FnFrame[] = [];

  const push = (frame: FnFrame) => stack.push(frame);
  const pop = () => stack.pop();
  const current = () => (stack.length > 0 ? stack[stack.length - 1] : null);

  const report = (node: ts.Node, kind: Kind, hook: string) => {
    const { line, character } = source.getLineAndCharacterOfPosition(node.getStart(source));
    violations.push({
      file: path.relative(ROOT, file),
      line: line + 1,
      col: character + 1,
      kind,
      hook,
    });
  };

  const visit = (node: ts.Node): void => {
    const hook = isHookCall(node);
    if (hook) {
      const frame = current();
      const frameKinds = stack.map((f) => f.kind);
      if (stack.length === 0) {
        report(node, "module-scope", hook);
      } else if (frameKinds.includes("class")) {
        report(node, "in-class", hook);
      } else if (frameKinds.includes("callback")) {
        report(node, "in-callback", hook);
      } else if (frameKinds[frameKinds.length - 1] === "other") {
        report(node, "plain-function", hook);
      } else if (isConditionalHook(node)) {
        report(node, "conditional", hook);
      } else if (frame?.body) {
        // An early return above this hook in the same block means the hook is
        // skipped on that path — React throws #300/#310 rather than #321, but
        // it crashes the screen just the same.
        const stmts = frame.body.statements;
        const idx = stmts.findIndex((s) => s.pos <= node.pos && node.end <= s.end);
        const earlierReturn = stmts
          .slice(0, idx < 0 ? stmts.length : idx)
          .some((s) => containsExit(s));
        if (earlierReturn) report(node, "after-return", hook);
      }
    }

    if (
      ts.isFunctionDeclaration(node) ||
      ts.isFunctionExpression(node) ||
      ts.isArrowFunction(node) ||
      ts.isMethodDeclaration(node) ||
      ts.isClassDeclaration(node) ||
      ts.isClassExpression(node)
    ) {
      const frame = classifyFunction(node, current());
      // The `class` marker has to survive for methods nested inside it.
      push(frame);
      ts.forEachChild(node, visit);
      pop();
      return;
    }

    ts.forEachChild(node, visit);
  };

  ts.forEachChild(source, visit);
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry.startsWith(".")) continue;
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(full) && !full.endsWith(".d.ts")) out.push(full);
  }
  return out;
}

const files = walk(SRC);
const violations: Violation[] = [];
for (const file of files) checkFile(file, violations);

if (violations.length === 0) {
  console.log(`PASS  no invalid hook placements across ${files.length} files`);
  process.exit(0);
}

console.log(`FAIL  ${violations.length} invalid hook placement(s):\n`);
for (const v of violations) {
  console.log(`  ${v.file}:${v.line}:${v.col}  ${v.kind.padEnd(15)} ${v.hook}`);
}
process.exit(1);
