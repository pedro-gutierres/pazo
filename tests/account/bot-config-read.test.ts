import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { parseTenantConfig, tenantConfig } from '../../src/account/access';
import { validateStoredBotConfig } from '../../src/account/business-profile-contract';
import { getTenantConfig } from '../../src/account/business-repo';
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

test('Leitor do perfil do negócio aceita bot_config válido com ofertas, horários, catálogo e canais', () => {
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
    catalog_items: [
      {
        id: 'srv-1',
        name: 'Mentoria',
        checked: true,
        kind: 'service',
        pricing: 'paid',
        price: 'R$ 200',
        currency: 'BRL',
        duration: '1h',
        modality: 'online',
      },
    ],
    channels: {
      whatsapp: { rule_id: 'rule-1', allow_catalog_actions: true },
    },
  });

  const checked = validateStoredBotConfig(raw);
  assert.equal(checked.ok, true);
  assert.equal(checked.config.business_name, 'Estúdio Aurora');
  assert.deepEqual(checked.config.offerings, ['in_person_services', 'online_services']);
  assert.equal(checked.config.catalog_items?.[0]?.name, 'Mentoria');
  assert.equal(checked.config.channels?.whatsapp?.rule_id, 'rule-1');

  const logs = captureConsoleErrors(() => {
    const loaded = tenantConfig({ id: 'tenant-ok', bot_config: raw });
    assert.equal(loaded.business_name, 'Estúdio Aurora');
  });
  assert.deepEqual(logs, []);
});

test('Leitor do perfil do negócio registra erro com tenant_id e devolve padrão seguro quando um campo tem tipo errado', () => {
  const cases = [
    { label: 'offerings como string', raw: JSON.stringify({ offerings: 'in_person_services' }) },
    { label: 'business_name numérico', raw: JSON.stringify({ business_name: 123 }) },
    { label: 'team_structure desconhecida', raw: JSON.stringify({ team_structure: 'enterprise' }) },
    {
      label: 'item de catálogo sem nome string',
      raw: JSON.stringify({ catalog_items: [{ id: '1', name: 42, checked: true }] }),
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
        "INSERT INTO tenants(id,name,phone_number_id,bot_config) VALUES ('tenant-broken','Negócio','unconfigured:broken','{quebrado')",
      )
      .run();
    const logs: string[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => {
      logs.push(args.map((arg) => String(arg)).join(' '));
    };
    try {
      const loaded = await getTenantConfig(db as unknown as D1Database, 'tenant-broken');
      assert.deepEqual(loaded, { business_name: '' });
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
