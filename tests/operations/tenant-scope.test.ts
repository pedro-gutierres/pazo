import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { BILLING_EXCEPTIONS } from './tenant-scope/billing-exceptions';
import { CHANNELS_EXCEPTIONS } from './tenant-scope/channels-exceptions';
import { OTHER_EXCEPTIONS } from './tenant-scope/other-exceptions';
import { auditSources, listBackendFiles, loadTenantTables } from './tenant-scope/sql-audit';

const EXCEPTIONS = [...CHANNELS_EXCEPTIONS, ...BILLING_EXCEPTIONS, ...OTHER_EXCEPTIONS];

test('Consultas SQL em tabelas com tenant_id filtram por negócio ou têm exceção revisada', () => {
  const tenantTables = loadTenantTables(path.resolve('migrations/0001_schema.sql'));
  assert.equal(tenantTables.size, 78);
  for (const required of [
    'agenda_config',
    'agenda_returns',
    'agenda_attendance',
    'agenda_schedules',
    'agenda_service_details',
    'appointments',
    'attendance_profiles',
    'attendance_bindings',
    'attendance_settings',
    'attendance_owner_questions',
    'attendance_grave_cases',
    'business_addons',
    'connection_tracking_configs',
    'business_people',
    'catalog_items',
    'contact_addresses',
    'contacts',
    'store_attendance',
    'store_product_details',
    'orders_attendance',
    'order_option_groups',
    'order_options',
    'order_delivery_zones',
    'orders',
    'order_items',
    'order_drafts',
    'quotes_attendance',
    'quote_service_details',
    'quotes',
    'quote_options',
    'quote_media',
    'channel_settings',
    'consultive_attendance_rules',
    'conversations',
    'rules',
    'messages',
    'followup_jobs',
    'integration_connections',
    'integration_events',
    'integration_jobs',
  ]) {
    assert.ok(tenantTables.has(required), `Tabela esperada ausente: ${required}`);
  }

  const backendFiles = listBackendFiles(path.resolve('src'), path.resolve('src/client')).map(
    (file) => ({
      file,
      source: fs.readFileSync(file, 'utf8'),
    }),
  );
  const { unapproved, ambiguous, mismatchedCounts } = auditSources(
    backendFiles,
    tenantTables,
    EXCEPTIONS,
  );

  assert.deepEqual(
    unapproved,
    [],
    `Consultas sem tenant_id fora da lista de exceções:\n${unapproved
      .map((item) => `- ${item.file}:${item.line} [${item.tables.join(', ')}] => ${item.sql}`)
      .join('\n')}`,
  );
  assert.deepEqual(
    ambiguous,
    [],
    `Consultas que casaram com mais de uma exceção:\n${ambiguous
      .map(({ finding, matches }) => `- ${finding.file}:${finding.line} (${matches.length} itens)`)
      .join('\n')}`,
  );
  assert.deepEqual(
    mismatchedCounts,
    [],
    `Exceções obsoletas ou com contagem divergente:\n${mismatchedCounts
      .map(
        ({ entry, expected, actual }) =>
          `- ${entry.file} (${entry.snippet}): esperado ${expected}, encontrado ${actual}`,
      )
      .join('\n')}`,
  );
});

test('Detector acusa consulta sem tenant_id em SELECT, UPDATE, DELETE e WITH e ignora INSERT', () => {
  const tenantTables = loadTenantTables(path.resolve('migrations/0001_schema.sql'));
  const fakeVar = 'tenant_id_fake';
  const synthetic = [
    {
      file: 'src/agenda/probe.ts',
      source: `
        const q1 = 'SELECT id FROM appointments WHERE id = ?1';
        const q2 = \`UPDATE conversations SET contact_name = ?1 WHERE id = \${${fakeVar}}\`;
        const q3 = "DELETE FROM rules WHERE id = ?1";
        const q4 = 'WITH pending AS (SELECT id FROM messages WHERE status = "received") SELECT * FROM pending';
        const q5 = 'INSERT INTO appointments (tenant_id, patient_name, scheduled_at) VALUES (?1, ?2, ?3)';
        const ok = 'SELECT id FROM appointments WHERE tenant_id = ?1 AND id = ?2';
      `,
    },
  ];
  const { unapproved } = auditSources(synthetic, tenantTables, []);
  assert.equal(unapproved.length, 4);
  assert.deepEqual(
    unapproved.map((item) => item.tables),
    [['appointments'], ['conversations'], ['rules'], ['messages']],
  );
});

test('Detector falha quando uma exceção fica obsoleta ou muda de contagem', () => {
  const tenantTables = loadTenantTables(path.resolve('migrations/0001_schema.sql'));
  const result = auditSources(
    [
      {
        file: 'src/agenda/probe.ts',
        source: 'const ok = "SELECT id FROM appointments WHERE tenant_id = ?1";',
      },
    ],
    tenantTables,
    [
      {
        file: 'src/agenda/probe.ts',
        snippet: 'SELECT id FROM appointments WHERE id = ?1',
        category: 'chave globalmente única no schema',
        reason: 'Exceção de teste para verificar detecção de sobras.',
      },
    ],
  );
  assert.equal(result.unapproved.length, 0);
  assert.equal(result.mismatchedCounts.length, 1);
  assert.equal(result.mismatchedCounts[0].actual, 0);
});
