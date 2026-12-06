import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const D1_SCHEMA_QUERY = `SELECT type, name, sql FROM sqlite_schema
WHERE sql IS NOT NULL AND name NOT GLOB 'sqlite_*'
  AND name NOT IN ('_cf_KV', 'd1_migrations')
ORDER BY type, name`;

export function expectedD1Schema(directory = 'migrations') {
  const database = new DatabaseSync(':memory:');
  try {
    for (const file of readdirSync(directory)
      .filter((name) => name.endsWith('.sql'))
      .sort()) {
      database.exec(readFileSync(join(directory, file), 'utf8'));
    }
    const violations = database.prepare('PRAGMA foreign_key_check').all();
    if (violations.length)
      throw new Error('Chaves estrangeiras inválidas: ' + JSON.stringify(violations));
    return database.prepare(D1_SCHEMA_QUERY).all();
  } finally {
    database.close();
  }
}

function normalizeSql(sql) {
  const tokens = sql.match(
    /--[^\r\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|"(?:""|[^"])*"|`[^`]*`|\[[^\]]*\]|\w+|\S/g,
  );
  return JSON.stringify(
    tokens
      .filter((token) => !token.startsWith('--') && !token.startsWith('/*'))
      .map((token) => {
        if (token.startsWith("'")) return token;
        if (['"', '`', '['].includes(token[0])) return token.slice(1, -1).toLowerCase();
        return token.toLowerCase();
      }),
  );
}

export function compareD1Schemas(expected, actual) {
  const toMap = (rows) =>
    new Map(rows.map(({ type, name, sql }) => [`${type} ${name}`, normalizeSql(sql)]));
  const expectedObjects = toMap(expected);
  const actualObjects = toMap(actual);
  return {
    missing: [...expectedObjects.keys()].filter((object) => !actualObjects.has(object)),
    changed: [...expectedObjects.keys()].filter(
      (object) =>
        actualObjects.has(object) && expectedObjects.get(object) !== actualObjects.get(object),
    ),
    unexpected: [...actualObjects.keys()].filter((object) => !expectedObjects.has(object)),
  };
}
