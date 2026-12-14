import { realpathSync } from 'node:fs';
import { basename } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

const transformedTables = new Set([
  'agenda_attendance',
  'channel_settings',
  'consultive_channel_rules',
  'store_attendance',
  'workspace_tracking_configs',
]);
const ignoredTables = new Set(['_cf_KV', 'd1_migrations']);
const identifier = (value) => '"' + value.replaceAll('"', '""') + '"';

function columns(db, schema, table) {
  return db
    .prepare(`PRAGMA ${schema}.table_info(${identifier(table)})`)
    .all()
    .map(({ name }) => name);
}

function projectionDifference(db, table, names, from, to) {
  const fields = names.map(identifier).join(', ');
  const relation = (schema) =>
    `SELECT ${fields}, COUNT(*) FROM ${schema}.${identifier(table)} GROUP BY ${fields}`;
  return db.prepare(`SELECT COUNT(*) AS n FROM (${relation(from)} EXCEPT ${relation(to)})`).get().n;
}

const originChecks = [
  {
    description: 'importacao_whatsapp_com_origem_divergente',
    sql: `SELECT COUNT(*) AS n FROM atual.whatsapp_import_batches b
      JOIN anterior.whatsapp_import_batches old USING(object_key)
      LEFT JOIN anterior.channel_accounts a ON a.tenant_id=old.tenant_id AND a.id=b.channel_account_id
        AND a.channel='whatsapp' AND a.external_account_id=old.phone_number_id
      WHERE a.id IS NULL`,
  },
  {
    description: 'midia_whatsapp_sem_origem_comprovada',
    sql: `SELECT COUNT(*) AS n FROM atual.whatsapp_history_media b
      WHERE EXISTS (SELECT 1 FROM anterior.whatsapp_history_media old
        WHERE old.tenant_id=b.tenant_id AND old.generation=b.generation AND old.message_id=b.message_id)
        AND NOT EXISTS (SELECT 1 FROM anterior.messages m WHERE m.tenant_id=b.tenant_id
          AND m.wa_message_id=b.message_id AND m.channel_account_id=b.channel_account_id)`,
  },
  {
    description: 'sincronizacao_whatsapp_sem_origem_comprovada',
    sql: `SELECT COUNT(*) AS n FROM atual.whatsapp_sync b
      WHERE EXISTS (SELECT 1 FROM anterior.whatsapp_sync old
        WHERE old.tenant_id=b.tenant_id AND old.generation=b.generation AND old.kind=b.kind)
        AND NOT EXISTS (SELECT 1 FROM anterior.channel_accounts a
          WHERE a.tenant_id=b.tenant_id AND a.id=b.channel_account_id
            AND a.channel='whatsapp' AND a.connection_version=b.generation
            AND NOT EXISTS (SELECT 1 FROM anterior.channel_accounts other WHERE other.tenant_id=a.tenant_id
              AND other.channel='whatsapp' AND other.connection_version=a.connection_version AND other.id<>a.id))`,
  },
  {
    description: 'followup_com_origem_divergente',
    sql: `SELECT COUNT(*) AS n FROM atual.followup_jobs j
      JOIN anterior.followup_jobs old USING(id)
      LEFT JOIN anterior.conversations c ON c.id=old.conversation_id AND c.tenant_id=old.tenant_id
      WHERE c.channel_account_id IS NOT j.channel_account_id`,
  },
  {
    description: 'entrega_meta_com_origem_divergente',
    sql: `SELECT COUNT(*) AS n FROM atual.integration_deliveries d
      JOIN anterior.integration_deliveries old USING(id)
      LEFT JOIN anterior.conversations c ON c.id=old.conversation_id AND c.tenant_id=old.tenant_id
      WHERE old.kind='meta_capi' AND c.channel_account_id IS NOT d.channel_account_id`,
  },
  {
    description: 'trabalhos_legados_de_followup_pendentes_sem_versao_registrada',
    sql: `SELECT COUNT(*) AS n FROM anterior.followup_jobs WHERE status IN ('pending','processing')`,
  },
  {
    description: 'entregas_legadas_meta_pendentes_sem_versao_registrada',
    sql: `SELECT COUNT(*) AS n FROM anterior.integration_deliveries WHERE kind='meta_capi' AND status='pending'`,
  },
];

export function auditHistory(before, after) {
  const paths = [realpathSync(before), realpathSync(after)];
  if (paths[0] === paths[1]) throw new Error('Use cópias distintas do banco anterior e do atual.');
  const db = new DatabaseSync(':memory:');
  try {
    for (const [name, path] of [
      ['anterior', paths[0]],
      ['atual', paths[1]],
    ]) {
      db.prepare(`ATTACH DATABASE ? AS ${name}`).run(pathToFileURL(path).href + '?mode=ro');
    }
    db.exec('PRAGMA query_only=ON; BEGIN');
    const tables = db
      .prepare(`SELECT name FROM anterior.sqlite_schema
      WHERE type='table' AND name NOT GLOB 'sqlite_*' ORDER BY name`)
      .all();
    const differences = [];
    for (const { name } of tables) {
      if (transformedTables.has(name) || ignoredTables.has(name)) continue;
      const originals = columns(db, 'anterior', name);
      const current = new Set(columns(db, 'atual', name));
      if (originals.some((field) => !current.has(field))) {
        differences.push({ table: name, issue: 'schema_sem_equivalente' });
        continue;
      }
      const beforeOnly = projectionDifference(db, name, originals, 'anterior', 'atual');
      const afterOnly = projectionDifference(db, name, originals, 'atual', 'anterior');
      if (beforeOnly || afterOnly) differences.push({ table: name, beforeOnly, afterOnly });
    }
    const origins = originChecks.flatMap(({ description, sql }) => {
      const { n } = db.prepare(sql).get();
      return n ? [{ description, affected: n }] : [];
    });
    const integrity = Object.fromEntries(
      ['anterior', 'atual'].map((schema) => [
        schema,
        {
          valid: db
            .prepare(`PRAGMA ${schema}.integrity_check`)
            .all()
            .every(({ integrity_check }) => integrity_check === 'ok'),
          foreignKeyViolations: db.prepare(`PRAGMA ${schema}.foreign_key_check`).all().length,
        },
      ]),
    );
    return { differences, origins, integrity, excludedPreferences: [...transformedTables] };
  } finally {
    db.close();
  }
}

if (
  process.argv[1] &&
  basename(process.argv[1]) === 'audit-multiconnection-history.mjs' &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (process.argv.length !== 4) {
    console.error(
      'Uso: node scripts/audit-multiconnection-history.mjs anterior.sqlite atual.sqlite',
    );
    process.exitCode = 2;
  } else {
    try {
      const report = auditHistory(process.argv[2], process.argv[3]);
      console.log(JSON.stringify(report, null, 2));
      if (
        report.differences.length ||
        report.origins.length ||
        Object.values(report.integrity).some((state) => !state.valid || state.foreignKeyViolations)
      ) {
        process.exitCode = 1;
      }
    } catch {
      console.error(
        'Não foi possível comparar as cópias. Confira os caminhos e os dois formatos do schema.',
      );
      process.exitCode = 2;
    }
  }
}
