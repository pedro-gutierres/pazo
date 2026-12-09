import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import {
  createContactAddress,
  deleteContactAddress,
  ensureContact,
  getContactById,
  listContactAddresses,
  listContacts,
  normalizeContactEmail,
  updateContactEmailStatement,
  updateContactNotes,
} from '../../src/contacts';
import { MockD1Database } from '../helpers/d1-mock';

function createDb() {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  db.sqlite
    .prepare(
      `INSERT INTO tenants(id, name, preset_id) VALUES ('t1', 'Pizzaria', 'agenda_services')`,
    )
    .run();
  return db;
}

test('Contatos: deduplica por telefone/BSUID/Instagram e gerencia endereços salvos', async () => {
  const db = createDb();
  const d1 = db as unknown as D1Database;

  const first = await ensureContact(d1, 't1', {
    phone: '5511999990000',
    name: 'Maria',
  });
  assert.equal(first.name, 'Maria');
  assert.equal(first.phone, '5511999990000');

  // Mesmo telefone com BSUID reaproveita o mesmo contato e enriquece o BSUID
  const enriched = await ensureContact(d1, 't1', {
    phone: '5511999990000',
    whatsappBsuid: 'BR.12345',
    name: 'Outro Nome',
  });
  assert.equal(enriched.id, first.id);
  assert.equal(enriched.whatsapp_bsuid, 'BR.12345');
  assert.equal(enriched.name, 'Maria');

  // Notas do contato
  assert.equal(await updateContactNotes(d1, 't1', first.id, 'Sem cebola'), true);
  assert.equal((await getContactById(d1, 't1', first.id))?.notes, 'Sem cebola');

  // Endereços do contato
  const addr1 = await createContactAddress(d1, 't1', first.id, {
    label: 'Casa',
    street: 'Rua das Flores',
    number: '123',
    neighborhood: 'Centro',
    isDefault: true,
  });
  const addr2 = await createContactAddress(d1, 't1', first.id, {
    label: 'Trabalho',
    street: 'Av. Paulista',
    number: '1000',
    isDefault: true,
  });
  const addresses = await listContactAddresses(d1, 't1', first.id);
  assert.equal(addresses.length, 2);
  assert.equal(addresses[0]?.id, addr2);
  assert.equal(addresses[0]?.is_default, 1);
  assert.equal(addresses[1]?.is_default, 0);

  assert.equal(await deleteContactAddress(d1, 't1', addr1), true);
  assert.equal((await listContactAddresses(d1, 't1', first.id)).length, 1);
  assert.equal((await listContacts(d1, 't1')).length, 1);

  // Índices UNIQUE parciais impedem duplicidade em ensureContact concorrente
  const [c1, c2] = await Promise.all([
    ensureContact(d1, 't1', { phone: '5511888887777', name: 'Ana' }),
    ensureContact(d1, 't1', { phone: '5511888887777', name: 'Ana' }),
  ]);
  assert.equal(c1.id, c2.id);
  assert.equal((await listContacts(d1, 't1')).length, 2);
});

test('Contatos: e-mail é normalizado e lixo é recusado', () => {
  assert.equal(normalizeContactEmail(' Ana@Gmail.com '), 'ana@gmail.com');
  assert.equal(normalizeContactEmail('mailto:ana@gmail.com'), 'ana@gmail.com');
  for (const bad of ['ana arroba gmail', 'ana@gmail', 'a b@c.com', 'a@@b.com', '', 42, null]) {
    assert.equal(normalizeContactEmail(bad), null, String(bad));
  }
  assert.equal(normalizeContactEmail(`${'a'.repeat(250)}@b.com`), null);
});

test('Contatos: e-mail gravado aparece no contato', async () => {
  const db = createDb();
  const d1 = db as unknown as D1Database;
  const contact = await ensureContact(d1, 't1', { phone: '5511988887777' });
  assert.equal(contact.email, null);
  await updateContactEmailStatement(d1, 't1', contact.id, 'ana@gmail.com').run();
  assert.equal((await getContactById(d1, 't1', contact.id))?.email, 'ana@gmail.com');
});
