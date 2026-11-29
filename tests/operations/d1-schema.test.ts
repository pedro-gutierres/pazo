import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { compareD1Schemas, D1_SCHEMA_QUERY, expectedD1Schema } from '../../scripts/d1-schema.mjs';

test('Verificação D1 detecta objetos ausentes, alterados e legados', () => {
  const expected = expectedD1Schema();
  const actual = expected.filter((object) => object.name !== 'maintenance_checkpoints');
  const users = actual.find((object) => object.name === 'users');
  assert.ok(users);
  actual.push({ type: 'table', name: 'legacy_users', sql: 'CREATE TABLE legacy_users (id INT)' });
  users.sql = users.sql.replace(', session_version INTEGER NOT NULL DEFAULT 1', '');

  assert.deepEqual(compareD1Schemas(expectedD1Schema(), actual), {
    missing: ['table maintenance_checkpoints'],
    changed: ['table users'],
    unexpected: ['table legacy_users'],
  });
});

test('Verificação D1 ignora formatação e metadados internos, mas não literais', () => {
  const expected = [
    { type: 'table', name: 'sample', sql: "CREATE TABLE sample (value TEXT DEFAULT 'A -- B')" },
  ];
  const database = new DatabaseSync(':memory:');
  try {
    database.exec(`
      CREATE TABLE d1_migrations (name TEXT UNIQUE);
      CREATE TABLE _cf_KV (key BLOB PRIMARY KEY);
      CREATE table "sample" ( value text DEFAULT /* test */ 'A -- B' );
    `);
    const actual = database.prepare(D1_SCHEMA_QUERY).all();
    assert.deepEqual(compareD1Schemas(expected, actual), {
      missing: [],
      changed: [],
      unexpected: [],
    });
    assert.deepEqual(
      compareD1Schemas(expected, [
        { ...expected[0], sql: expected[0].sql.replace("'A -- B'", "'a -- b'") },
      ]).changed,
      ['table sample'],
    );
  } finally {
    database.close();
  }
});
