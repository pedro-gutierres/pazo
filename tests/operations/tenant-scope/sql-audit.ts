// Lê o código do servidor e acha consultas em tabelas de negócio sem `tenant_id`.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { EXPR, type TenantScopeException } from './exception-types';

interface SqlLiteral {
  text: string;
  line: number;
}

interface AuditFinding {
  file: string;
  line: number;
  tables: string[];
  sql: string;
}

const REGEX_KEYWORDS = new Set([
  'return',
  'throw',
  'case',
  'delete',
  'void',
  'typeof',
  'instanceof',
  'in',
  'of',
  'await',
  'yield',
  'new',
  'else',
  'do',
  'as',
  'satisfies',
]);

const SQL_START = /^\s*(?:SELECT|UPDATE|DELETE|WITH)\b/i;
const TABLE_REFERENCE =
  /\b(?:FROM|JOIN|UPDATE(?:\s+OR\s+(?:IGNORE|REPLACE|ROLLBACK|ABORT|FAIL))?)\s+(?:[a-zA-Z_][a-zA-Z0-9_]*\.)?[`"[]?([a-zA-Z_][a-zA-Z0-9_]*)[`"\]]?/gi;

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

export function loadTenantTables(schemaPath: string): Set<string> {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(fs.readFileSync(schemaPath, 'utf8'));
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all() as { name: string }[];
    const withTenantId = new Set<string>();
    for (const { name } of tables) {
      const cols = db.prepare(`PRAGMA table_info(${name})`).all() as { name: string }[];
      if (cols.some((col) => col.name === 'tenant_id')) {
        withTenantId.add(name.toLowerCase());
      }
    }
    return withTenantId;
  } finally {
    db.close();
  }
}

function extractLiterals(source: string): SqlLiteral[] {
  const literals: SqlLiteral[] = [];
  const len = source.length;
  let i = 0;
  let line = 1;
  let canRegex = true;

  function scanRegex() {
    i++;
    let inClass = false;
    while (i < len) {
      const ch = source[i];
      if (ch === '\n') break;
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === '[') inClass = true;
      else if (ch === ']') inClass = false;
      else if (ch === '/' && !inClass) {
        i++;
        while (i < len && /[a-z]/i.test(source[i])) i++;
        break;
      }
      i++;
    }
    canRegex = false;
  }

  function scanQuote(quote: string) {
    const startLine = line;
    i++;
    let val = '';
    while (i < len) {
      const ch = source[i];
      if (ch === '\\') {
        if (source[i + 1] === '\n') line++;
        val += ch + (source[i + 1] || '');
        i += 2;
        continue;
      }
      if (ch === quote) {
        i++;
        break;
      }
      if (ch === '\n') line++;
      val += ch;
      i++;
    }
    literals.push({ text: val, line: startLine });
    canRegex = false;
  }

  function scanTemplate() {
    const startLine = line;
    i++;
    let val = '';
    while (i < len) {
      const ch = source[i];
      if (ch === '\\') {
        if (source[i + 1] === '\n') line++;
        val += ch + (source[i + 1] || '');
        i += 2;
        continue;
      }
      if (ch === '`') {
        i++;
        break;
      }
      if (ch === '$' && source[i + 1] === '{') {
        i += 2;
        val += EXPR;
        canRegex = true;
        scanTokens(true);
        continue;
      }
      if (ch === '\n') line++;
      val += ch;
      i++;
    }
    literals.push({ text: val, line: startLine });
    canRegex = false;
  }

  function scanTokens(inInterpolation: boolean) {
    let depth = 1;
    while (i < len) {
      const ch = source[i];
      if (ch === '\n') {
        line++;
        i++;
        continue;
      }
      if (/\s/.test(ch)) {
        i++;
        continue;
      }
      if (ch === '/' && source[i + 1] === '/') {
        i += 2;
        while (i < len && source[i] !== '\n') i++;
        continue;
      }
      if (ch === '/' && source[i + 1] === '*') {
        i += 2;
        while (i < len && !(source[i] === '*' && source[i + 1] === '/')) {
          if (source[i] === '\n') line++;
          i++;
        }
        i += 2;
        continue;
      }
      if (ch === "'" || ch === '"') {
        scanQuote(ch);
        continue;
      }
      if (ch === '`') {
        scanTemplate();
        continue;
      }
      if (ch === '/' && canRegex) {
        scanRegex();
        continue;
      }
      if (inInterpolation) {
        if (ch === '{') {
          depth++;
          canRegex = true;
          i++;
          continue;
        }
        if (ch === '}') {
          depth--;
          i++;
          if (depth === 0) return;
          canRegex = false;
          continue;
        }
      }
      if (/[a-zA-Z_$]/.test(ch)) {
        let word = '';
        while (i < len && /[a-zA-Z0-9_$]/.test(source[i])) word += source[i++];
        canRegex = REGEX_KEYWORDS.has(word);
        continue;
      }
      if (/[0-9]/.test(ch)) {
        while (i < len && /[0-9a-fA-FxXoObBn_.]/.test(source[i])) i++;
        canRegex = false;
        continue;
      }
      if (ch === ')' || ch === ']' || ch === '}') {
        canRegex = false;
        i++;
        continue;
      }
      if ((ch === '+' && source[i + 1] === '+') || (ch === '-' && source[i + 1] === '-')) {
        canRegex = false;
        i += 2;
        continue;
      }
      if (ch === '!' && !canRegex) {
        i++;
        continue;
      }
      canRegex = true;
      i++;
    }
  }

  scanTokens(false);
  return literals;
}

export function listBackendFiles(rootDir: string, clientDir: string): string[] {
  const files: string[] = [];
  function walk(dir: string) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (path.resolve(full) === path.resolve(clientDir)) continue;
        walk(full);
      } else if (entry.isFile() && entry.name.endsWith('.ts')) {
        files.push(path.relative(process.cwd(), full).replaceAll(path.sep, '/'));
      }
    }
  }
  walk(rootDir);
  return files.sort();
}

export function auditSources(
  files: { file: string; source: string }[],
  tenantTables: Set<string>,
  exceptions: TenantScopeException[],
) {
  const hits = new Map<TenantScopeException, number>(exceptions.map((entry) => [entry, 0]));
  const unapproved: AuditFinding[] = [];
  const ambiguous: { finding: AuditFinding; matches: TenantScopeException[] }[] = [];

  for (const { file, source } of files) {
    for (const literal of extractLiterals(source)) {
      if (!SQL_START.test(literal.text)) continue;
      const cleanSql = literal.text.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ');
      const touched = new Set<string>();
      for (const match of cleanSql.matchAll(TABLE_REFERENCE)) {
        const table = match[1].toLowerCase();
        if (tenantTables.has(table)) touched.add(table);
      }
      if (!touched.size || /\btenant_id\b/i.test(cleanSql)) continue;

      const normalizedSql = normalizeWhitespace(literal.text);
      const finding: AuditFinding = {
        file,
        line: literal.line,
        tables: [...touched].sort(),
        sql: normalizedSql,
      };
      const matched = exceptions.filter(
        (entry) =>
          entry.file === file && normalizedSql.includes(normalizeWhitespace(entry.snippet)),
      );
      if (matched.length === 0) {
        unapproved.push(finding);
      } else if (matched.length > 1) {
        ambiguous.push({ finding, matches: matched });
      } else {
        hits.set(matched[0], (hits.get(matched[0]) ?? 0) + 1);
      }
    }
  }

  const mismatchedCounts = exceptions
    .map((entry) => ({
      entry,
      expected: entry.occurrences ?? 1,
      actual: hits.get(entry) ?? 0,
    }))
    .filter(({ expected, actual }) => actual !== expected);

  return { unapproved, ambiguous, mismatchedCounts };
}
