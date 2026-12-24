import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { EN } from './index.ts';

const ROOT = new URL('../', import.meta.url).pathname;
const CYR = /[А-Яа-яЁё]/;
const IGNORE = new Set<string>(['docs/parse.ts', 'docs/scheme.ts']);

function callee(n: ts.Node): string | null {
  return ts.isCallExpression(n) && ts.isIdentifier(n.expression) ? n.expression.text : null;
}

function translated(n: ts.Node): boolean {
  const p = n.parent;
  if (callee(p) === 't' && (p as ts.CallExpression).arguments[0] === n) return true;
  if (ts.isConditionalExpression(p) && callee(p.parent) === 't') return true;
  if (ts.isPropertyAssignment(p) && p.name.getText() === 'group' && ts.isStringLiteral(n)) return true;
  if (ts.isConditionalExpression(p) && p.whenFalse === n && /^!?isEn$/.test(p.condition.getText())) return true;
  if (ts.isArrayLiteralExpression(p) && callee(p.parent) === 'plural') return true;
  if (ts.isPropertyAssignment(p) && p.name === n) return true;
  if (ts.isCaseClause(p) || ts.isBinaryExpression(p)) return true;
  return false;
}

function files(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === 'en' ? [] : files(p);
    return /\.tsx?$/.test(name) && !/\.test\.ts$/.test(name) ? [p] : [];
  });
}

test('каждая русская строка интерфейса переведена', () => {
  const problems: string[] = [];
  for (const file of files(ROOT)) {
    const rel = relative(ROOT, file);
    if (IGNORE.has(rel)) continue;
    const src = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true,
      file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const where = (n: ts.Node) => `${rel}:${src.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
    const visit = (n: ts.Node): void => {
      if (ts.isTemplateExpression(n) && CYR.test(n.getText())) {
        problems.push(`${where(n)} шаблонная строка с русским текстом: ${n.getText().slice(0, 80)}`);
        return;
      }
      if (ts.isJsxText(n) && CYR.test(n.text)) problems.push(`${where(n)} JSX-текст без t(): ${n.text.trim().slice(0, 80)}`);
      if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && CYR.test(n.text)) {
        if (!EN[n.text]) problems.push(`${where(n)} нет перевода: ${n.text.slice(0, 80)}`);
        else if (!translated(n)) problems.push(`${where(n)} строка не обёрнута в t(): ${n.text.slice(0, 80)}`);
      }
      ts.forEachChild(n, visit);
    };
    visit(src);
  }
  assert.deepEqual(problems, []);
});

test('в переводах нет русских букв', () => {
  const bad = Object.entries(EN).filter(([, v]) => CYR.test(v)).map(([k]) => k);
  assert.deepEqual(bad, []);
});
