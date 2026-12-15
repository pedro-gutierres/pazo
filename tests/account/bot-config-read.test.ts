import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { parseTenantConfig, tenantConfig } from '../../src/account/tenant-config';
import { validateStoredBotConfig } from '../../src/account/business-profile-contract';
import { getTenantById } from '../../src/app/workspace/tenant-repo';
import { MockD1Database } from '../helpers/d1-mock';

function captureConsoleErrors(run: () => void): string[] {
  const logged: string[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => {
    logged.push(args.map((arg) => String(arg)).join(' '));
  };
  try {
    run();
    return logged;
  } finally {
    console.error = original;
  }
}

test('Leitor do perfil do negócio aceita business_profile válido com horários e ignora chaves fora do perfil', () => {
  const raw = JSON.stringify({
    business_name: 'Estúdio Aurora',
    business_description: 'Aulas e mentorias presenciais e online.',
    team_structure: 'team',
    offerings: ['in_person_services', 'online_services'],
    in_person_location: 'own_place',
    hours_mode: 'scheduled',
    schedule_days: [
      {
        day: 1,
        enabled: true,
        startHour: '09',
        startMinute: '00',
        endHour: '18',
        endMinute: '00',
      },
    ],
    catalog_items: [{ id: 'srv-1', name: 'Legado' }],
    channels: { whatsapp: { rule_id: 'rule-1' } },
  });

  const checked = validateStoredBotConfig(raw);
  assert.equal(checked.ok, true);
  assert.equal(checked.config.business_name, 'Estúdio Aurora');
  assert.equal('offerings' in checked.config, false);
  assert.equal('team_structure' in checked.config, false);
  assert.equal('catalog_items' in checked.config, false);
  assert.equal('channels' in checked.config, false);

  const logs = captureConsoleErrors(() => {
    const loaded = tenantConfig({
      id: 'tenant-ok',
      business_profile: raw,
      active_people_count: 1,
      catalog: [
        { id: 'consulta', checked: true, name: 'Consulta', kind: 'service', modality: 'online' },
      ],
    });
    assert.deepEqual(loaded.offerings, ['online_services']);
    assert.equal(loaded.team_structure, 'solo');
    assert.equal(loaded.business_name, 'Estúdio Aurora');
  });
  assert.deepEqual(logs, []);
});

test('Leitor do perfil do negócio registra erro com tenant_id e devolve padrão seguro quando um campo tem tipo errado', () => {
  const cases = [
    { label: 'business_name numérico', raw: JSON.stringify({ business_name: 123 }) },
    {
      label: 'schedule_days com dia string',
      raw: JSON.stringify({ schedule_days: [{ day: '1', enabled: true }] }),
    },
    { label: 'lista na raiz', raw: JSON.stringify(['in_person_services']) },
  ];

  for (const item of cases) {
    const logs = captureConsoleErrors(() => {
      const config = parseTenantConfig(item.raw, 'tenant-bad-type');
      assert.deepEqual(config, { business_name: '' }, item.label);
    });
    assert.equal(logs.length, 1, item.label);
    const entry = JSON.parse(logs[0]!) as {
      event: string;
      tenant_id: string;
      reason?: string;
    };
    assert.equal(entry.event, 'BOT_CONFIG_INVALID', item.label);
    assert.equal(entry.tenant_id, 'tenant-bad-type', item.label);
    assert.match(entry.reason ?? '', /^(?:invalid_field:|not_an_object)/, item.label);
  }
});

test('Leitor do perfil do negócio registra erro com tenant_id e devolve padrão seguro para JSON quebrado', async () => {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  try {
    db.sqlite
      .prepare(
        "INSERT INTO tenants(id,name,business_profile) VALUES ('tenant-broken','Negócio','{quebrado')",
      )
      .run();
    const logs: string[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => {
      logs.push(args.map((arg) => String(arg)).join(' '));
    };
    try {
      const tenant = await getTenantById(db as unknown as D1Database, 'tenant-broken');
      assert.ok(tenant);
      assert.equal(tenantConfig(tenant).business_name, '');
    } finally {
      console.error = original;
    }
    assert.equal(logs.length, 1);
    const entry = JSON.parse(logs[0]!) as {
      event: string;
      tenant_id: string;
      reason?: string;
    };
    assert.equal(entry.event, 'BOT_CONFIG_INVALID');
    assert.equal(entry.tenant_id, 'tenant-broken');
    assert.equal(entry.reason, 'invalid_json');
  } finally {
    db.sqlite.close();
  }
});
