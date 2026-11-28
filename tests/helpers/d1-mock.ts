import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync as NodeDatabaseSync } from 'node:sqlite';

async function loadNodeSqlite(): Promise<typeof import('node:sqlite')> {
  const major = Number.parseInt(process.versions.node.split('.')[0] ?? '0', 10);
  if (major < 24) {
    throw new Error(
      `[Pazo Tests] Node.js v${process.versions.node} detectado, mas este projeto exige Node.js 24+ (com suporte a "node:sqlite"). ` +
        `Execute "nvm use" (usando o .nvmrc na raiz) ou atualize o Node.js.`,
    );
  }
  try {
    return await import('node:sqlite');
  } catch (err) {
    throw new Error(
      `[Pazo Tests] Módulo nativo "node:sqlite" indisponível no Node.js v${process.versions.node}. ` +
        `Este projeto exige Node.js 24+ (execute "nvm use").`,
      { cause: err },
    );
  }
}

const { DatabaseSync } = await loadNodeSqlite();

class MockPreparedStatement {
  private readonly db: NodeDatabaseSync;
  private readonly sql: string;
  private readonly params: unknown[];

  constructor(db: NodeDatabaseSync, sql: string, params: unknown[] = []) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }

  bind(...values: unknown[]): MockPreparedStatement {
    return new MockPreparedStatement(this.db, this.sql, values);
  }

  private normalizeParams(): (string | number | bigint | Uint8Array | null)[] {
    return this.params.map((v) => {
      if (v === undefined || v === null) return null;
      if (typeof v === 'boolean') return v ? 1 : 0;
      return v as string | number | bigint | Uint8Array;
    });
  }

  async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
    const stmt = this.db.prepare(this.sql);
    const row = stmt.get(...this.normalizeParams()) as Record<string, unknown> | undefined;
    if (!row) return null;
    if (colName) return (row[colName] as T) ?? null;
    return row as T;
  }

  allSync<T = Record<string, unknown>>(): {
    results: T[];
    success: boolean;
    meta: Record<string, unknown>;
  } {
    const stmt = this.db.prepare(this.sql);
    const rows = stmt.all(...this.normalizeParams()) as T[];
    return { results: rows, success: true, meta: {} };
  }

  runSync(): { success: boolean; meta: { changes: number; last_row_id: number } } {
    const stmt = this.db.prepare(this.sql);
    const info = stmt.run(...this.normalizeParams());
    return {
      success: true,
      meta: {
        changes: Number(info.changes ?? 0),
        last_row_id: Number(info.lastInsertRowid ?? 0),
      },
    };
  }
  async all<T = Record<string, unknown>>() {
    return this.allSync<T>();
  }
  async run() {
    return this.runSync();
  }
}

export class MockD1Database {
  public readonly sqlite: NodeDatabaseSync;

  constructor() {
    this.sqlite = new DatabaseSync(':memory:');
  }

  prepare(sql: string): MockPreparedStatement {
    return new MockPreparedStatement(this.sqlite, sql);
  }

  async batch(statements: MockPreparedStatement[]) {
    const out = [];
    this.sqlite.exec('BEGIN');
    try {
      for (const s of statements) {
        const trimmed = (s as unknown as { sql: string }).sql.trim().toUpperCase();
        if (trimmed.startsWith('SELECT') || trimmed.startsWith('PRAGMA')) {
          out.push(s.allSync());
        } else {
          out.push(s.runSync());
        }
      }
      this.sqlite.exec('COMMIT');
      return out;
    } catch (err) {
      this.sqlite.exec('ROLLBACK');
      throw err;
    }
  }

  applyMigrations(migrationsDir: string): void {
    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort();

    for (const file of files) {
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf-8');
      this.sqlite.exec(sql);
    }
  }
}
