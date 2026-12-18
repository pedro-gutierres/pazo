import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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

function loadLegacyChannelSchema(database: DatabaseSync) {
  database.exec('PRAGMA foreign_keys = ON');
  database.exec(readFileSync('tests/fixtures/prelaunch-channel-neutrality-schema.sql', 'utf8'));
}

function legacyChannelDatabase() {
  const database = new DatabaseSync(':memory:');
  loadLegacyChannelSchema(database);
  database.exec(`
    INSERT INTO users(id,tenant_id,email,password_hash,name) VALUES(1,'t','dona@example.com','h','Dona');
    INSERT INTO tenants(id,name,owner_user_id) VALUES('t','Estúdio',1);
    INSERT INTO business_addons(tenant_id,addon) VALUES('t','crm');
    INSERT INTO channel_accounts(id,tenant_id,channel,external_account_id,status) VALUES
      (1,'t','whatsapp','phone','connected'), (2,'t','instagram','page','disconnected');
    INSERT INTO contacts(id,tenant_id,name) VALUES('contact','t','Lia');
    INSERT INTO conversations(id,tenant_id,channel,channel_account_id,external_contact_id,contact_id)
      VALUES('wa','t','whatsapp',1,'phone-contact','contact'), ('ig','t','instagram',2,'ig-contact','contact');
    INSERT INTO messages(id,tenant_id,channel,channel_account_id,conversation_id,direction,
      wa_message_id,external_message_id,wa_origin,wa_reply_to_id,body)
      VALUES
      (10,'t','whatsapp',1,'wa','in','legacy-id',NULL,'history',NULL,'foto'),
      (11,'t','instagram',2,'ig','out','stale-id','canonical-id','business_app','parent-id','resposta'),
      (13,'t','instagram',2,'ig','in',NULL,'legacy-id','live',NULL,'mensagem');
    INSERT INTO message_attachments VALUES(10,1,'private/file','image/jpeg','image');
    INSERT INTO attendance_qualification_evidence VALUES('t','wa','rule','v2',1,10,'trecho');
    INSERT INTO quotes(id,tenant_id,quote_number,conversation_id,service_name)
      VALUES('quote','t',1,'wa','Serviço');
    INSERT INTO quote_media(tenant_id,quote_id,message_id,media_type) VALUES('t','quote',10,'image');
    INSERT INTO whatsapp_reply_runs(conversation_id,trigger_message_id,reply_epoch,updated_at,lease_token,lease_until)
      VALUES('wa',10,5,123,'lease',456);
    INSERT INTO whatsapp_health_alerts(id,channel_account_id,tenant_id,recipient,workspace_name,
      workspace_slug,owner_slug,incident_at,attempts,kind)
      VALUES ('channel',1,'t','dona@example.com','Estúdio','estudio','dona','2031-01-01',2,'whatsapp'),
             ('claude',NULL,'t','dona@example.com','Estúdio','estudio','dona','2031-01-01',1,'attendance_claude');
    INSERT INTO business_people(id,tenant_id,name) VALUES(1,'t','Dona');
    INSERT INTO integration_connections(tenant_id,provider,person_id,external_account_id,created_at,updated_at)
      VALUES('t','google_calendar',1,'calendar',1,1);
    INSERT INTO appointments(id,tenant_id,contact_id,contact_phone,contact_name,scheduled_at,ends_at,
      professional_id,origin_conversation_id,manual_channel_account_id,confirmation_claim,checkin_claim,reminder_claim)
      VALUES
      (20,'t','contact','5511999990000','Lia','2031-01-01 10:00','2031-01-01 10:30',1,NULL,NULL,NULL,'sent',NULL),
      (21,'t','contact',NULL,'Lia','2031-01-01 11:00','2031-01-01 11:30',1,'ig',NULL,'confirmation',NULL,NULL),
      (22,'t','contact','5511999990000','Lia','2031-01-01 12:00','2031-01-01 12:30',1,NULL,1,NULL,NULL,'reminder'),
      (23,'t','contact',NULL,'Lia','2031-01-01 13:00','2031-01-01 13:30',1,NULL,2,NULL,NULL,NULL);
    INSERT INTO agenda_returns(id,tenant_id,appointment_id,contact_id,service_id,service_name,
      due_on,status,checkin_sent_at)
      VALUES(30,'t',20,'contact','service','Serviço','2031-02-01','checkin_sent','2031-01-02');
    UPDATE sqlite_sequence SET seq=seq+1000 WHERE name IN ('messages','appointments','agenda_returns');
    UPDATE business_people SET active=0 WHERE id=1;
    UPDATE conversations SET crm_entered_at=NULL,last_outbound_at=NULL,crm_stage_id=NULL,
      stage_updated_at='2031-02-01' WHERE tenant_id='t';
  `);
  return database;
}

function migrationSql(name = 'prelaunch-channel-neutrality') {
  return readFileSync(`scripts/migrations/${name}.sql`, 'utf8');
}

// O D1 roda o arquivo inteiro numa transação própria e a desfaz no primeiro erro.
function applyMigrationLikeD1(database: DatabaseSync, name?: string) {
  database.exec('BEGIN');
  try {
    database.exec(migrationSql(name));
    database.exec('COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}

test('As migrações pontuais deixam a transação para o D1', () => {
  for (const name of [
    'prelaunch-channel-neutrality',
    'prelaunch-viewer-role',
    'prelaunch-business-deletion',
    'prelaunch-two-roles',
  ]) {
    const sql = migrationSql(name).replace(/--[^\n]*/g, '');
    assert.doesNotMatch(sql, /^\s*(BEGIN(\s+TRANSACTION)?|COMMIT|END\s+TRANSACTION)\s*;/im);
    assert.doesNotMatch(sql, /\bOR\s+ROLLBACK\b|\bSAVEPOINT\b|\bRELEASE\b/i);
  }
});

test('Migração de canais preserva as linhas em cascata, a operação e os contadores', () => {
  using database = legacyChannelDatabase();
  const before = (table: string) => database.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all();
  const snapshotTables = [
    'message_attachments',
    'attendance_qualification_evidence',
    'quote_media',
    'agenda_returns',
    'conversations',
    'agenda_calendar_changes',
    'integration_deliveries',
  ];
  const snapshots = snapshotTables.map(before);
  const sequences = () =>
    database.prepare('SELECT name,seq FROM sqlite_sequence ORDER BY name').all();
  const originalSequences = sequences();
  const originalReplyRuns = before('whatsapp_reply_runs');
  const originalAlerts = before('whatsapp_health_alerts').map(({ kind, ...alert }) => ({
    ...alert,
    kind: kind === 'whatsapp' ? 'channel_health' : kind,
    channel: kind === 'whatsapp' ? 'whatsapp' : null,
  }));
  const originalAppointments = before('appointments');
  const expectedOrigins = ['whatsapp', 'instagram', 'whatsapp', 'instagram'];
  const originalMessages = before('messages').map(
    ({ wa_message_id, wa_origin, wa_reply_to_id, ...message }) => ({
      ...message,
      external_message_id: message.external_message_id ?? wa_message_id,
      message_origin: wa_origin,
      reply_to_external_id: wa_reply_to_id,
    }),
  );

  applyMigrationLikeD1(database);
  applyMigrationLikeD1(database, 'prelaunch-viewer-role');
  applyMigrationLikeD1(database, 'prelaunch-business-deletion');
  applyMigrationLikeD1(database, 'prelaunch-two-roles');

  assert.deepEqual(compareD1Schemas(expectedD1Schema(), database.prepare(D1_SCHEMA_QUERY).all()), {
    missing: [],
    changed: [],
    unexpected: [],
  });
  assert.equal(database.prepare('PRAGMA foreign_keys').get()?.foreign_keys, 1);
  assert.deepEqual(database.prepare('PRAGMA foreign_key_check').all(), []);
  assert.deepEqual(snapshotTables.map(before), snapshots);
  assert.deepEqual(sequences(), originalSequences);
  assert.deepEqual(before('channel_reply_runs'), originalReplyRuns);
  assert.deepEqual(
    before('operational_alerts').map((row) => ({ ...row })),
    originalAlerts,
  );
  assert.deepEqual(
    before('messages').map((row) => ({ ...row })),
    originalMessages,
  );
  assert.deepEqual(
    before('appointments').map((row) => ({ ...row })),
    originalAppointments.map((row, index) => ({
      ...row,
      origin_channel: expectedOrigins[index],
      manual_channel_account_id: row.id === 20 ? 1 : row.manual_channel_account_id,
    })),
  );
});

test('Migração só vincula uma reserva histórica com telefone válido e WhatsApp inequívoco', () => {
  using database = legacyChannelDatabase();
  database.exec(`
    UPDATE business_people SET active=1 WHERE id=1;
    INSERT INTO tenants(id,name) VALUES('ambiguous','Dois números'),('none','Sem número conectado');
    INSERT INTO business_people(id,tenant_id,name) VALUES(2,'ambiguous','Lia'),(3,'none','Marta');
    INSERT INTO channel_accounts(tenant_id,channel,external_account_id,status) VALUES
      ('ambiguous','whatsapp','ambiguous-1','connected'),
      ('ambiguous','whatsapp','ambiguous-2','connected'),
      ('none','whatsapp','old-phone','disconnected');
    INSERT INTO appointments(id,tenant_id,contact_phone,contact_name,scheduled_at,ends_at,professional_id,origin_channel)
      VALUES
      (24,'t',NULL,'Lia','2031-01-02 10:00','2031-01-02 10:30',1,'whatsapp'),
      (25,'t','fone 11999990000','Lia','2031-01-02 11:00','2031-01-02 11:30',1,'whatsapp'),
      (26,'ambiguous','5511999990000','Lia','2031-01-02 10:00','2031-01-02 10:30',2,'whatsapp'),
      (27,'none','5511999990000','Lia','2031-01-02 10:00','2031-01-02 10:30',3,'whatsapp'),
      (28,'t',' +55 (11) 99999-0000 ','Lia','2031-01-02 12:00','2031-01-02 12:30',1,'whatsapp'),
      (29,'t','5511999990000','Lia','2031-01-02 13:00','2031-01-02 13:30',1,'instagram');
  `);

  applyMigrationLikeD1(database);

  const links = database
    .prepare(`SELECT id, origin_channel, manual_channel_account_id
    FROM appointments WHERE id >= 24 ORDER BY id`)
    .all();
  assert.deepEqual(
    links.map((row) => ({ ...row })),
    [
      { id: 24, origin_channel: null, manual_channel_account_id: null },
      { id: 25, origin_channel: null, manual_channel_account_id: null },
      { id: 26, origin_channel: null, manual_channel_account_id: null },
      { id: 27, origin_channel: null, manual_channel_account_id: null },
      { id: 28, origin_channel: 'whatsapp', manual_channel_account_id: 1 },
      { id: 29, origin_channel: null, manual_channel_account_id: null },
    ],
  );
});

test('Migração de canais aborta quando o COALESCE colide na mesma conta', () => {
  using database = legacyChannelDatabase();
  database.exec(`INSERT INTO messages(id,tenant_id,channel_account_id,conversation_id,direction,external_message_id)
    VALUES(12,'t',1,'wa','in','legacy-id')`);
  const originalSchema = database.prepare(D1_SCHEMA_QUERY).all();
  const originalMessages = database.prepare('SELECT * FROM messages ORDER BY id').all();
  const originalAttachments = database.prepare('SELECT * FROM message_attachments').all();

  assert.throws(() => applyMigrationLikeD1(database), /UNIQUE constraint failed/);
  assert.equal(database.isTransaction, false);
  assert.deepEqual(database.prepare(D1_SCHEMA_QUERY).all(), originalSchema);
  assert.deepEqual(database.prepare('SELECT * FROM messages ORDER BY id').all(), originalMessages);
  assert.deepEqual(
    database.prepare('SELECT * FROM message_attachments').all(),
    originalAttachments,
  );
  assert.deepEqual(database.prepare('PRAGMA foreign_key_check').all(), []);
});

test('Migração de canais preserva a ausência dos contadores sem IDs anteriores', () => {
  using database = new DatabaseSync(':memory:');
  loadLegacyChannelSchema(database);
  const sequences = () =>
    database.prepare('SELECT name,seq FROM sqlite_sequence ORDER BY name').all();
  const originalSequences = sequences();

  applyMigrationLikeD1(database);

  assert.deepEqual(sequences(), originalSequences);
  assert.deepEqual(database.prepare('PRAGMA foreign_key_check').all(), []);
});

test('Migrações dos acessos preservam pessoas, negócios liberados e convites e deixam dois papéis', () => {
  using database = legacyChannelDatabase();
  applyMigrationLikeD1(database);
  database.exec(`
    INSERT INTO users(id,tenant_id,email,password_hash,name) VALUES
      (2,'t','ana@example.com','h','Ana'),(3,'t','leo@example.com','h','Leo');
    INSERT INTO account_teams(id,owner_user_id,name,slug) VALUES('team',1,'Equipe','equipe');
    INSERT INTO team_members(id,team_id,user_id,role) VALUES
      ('m','team',2,'member'),('g','team',3,'admin');
    INSERT INTO team_member_workspaces VALUES('m','t'),('g','t');
    INSERT INTO team_invites(id,team_id,name,email,role,workspace_ids_json,token_hash,invited_by_user_id,expires_at)
      VALUES('i','team','Bia','bia@example.com','admin','["t"]','hash',1,'2031-01-01'),
            ('j','team','Rui','rui@example.com','member','["t"]','hash-2',1,'2031-01-01');
  `);
  const setRole = (role: string) =>
    database.prepare("UPDATE team_members SET role=? WHERE id='m'").run(role);
  assert.throws(() => setRole('viewer'), /CHECK constraint failed/);
  const rows = () =>
    ['team_members', 'team_member_workspaces', 'team_invites'].map((table) =>
      database
        .prepare(`SELECT * FROM ${table} ORDER BY 1`)
        .all()
        .map((row) => ({ ...row })),
    );
  const before = rows();

  applyMigrationLikeD1(database, 'prelaunch-viewer-role');
  applyMigrationLikeD1(database, 'prelaunch-business-deletion');
  assert.deepEqual(rows(), before);

  applyMigrationLikeD1(database, 'prelaunch-two-roles');
  const onlyWatches = (row: Record<string, unknown>) =>
    row.role === 'member' ? { ...row, role: 'viewer' } : row;
  assert.deepEqual(
    rows(),
    before.map((table) => table.map(onlyWatches)),
  );
  assert.equal(before[1]!.length, 2);
  assert.deepEqual(database.prepare('PRAGMA foreign_key_check').all(), []);
  assert.deepEqual(compareD1Schemas(expectedD1Schema(), database.prepare(D1_SCHEMA_QUERY).all()), {
    missing: [],
    changed: [],
    unexpected: [],
  });
  assert.throws(() => setRole('member'), /CHECK constraint failed/);
  setRole('admin');
});
