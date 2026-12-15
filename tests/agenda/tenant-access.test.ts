import assert from 'node:assert/strict';
import test from 'node:test';
import { ensureConversation } from '../../src/channels';
import { tenantAccessFixture } from '../helpers/tenant-access';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';

test('Agendamento rejeita IDs de outro negócio na edição, exclusão e confirmação de atendimento', async (t) => {
  const { db, owner, rejectForeignId } = await tenantAccessFixture(t);
  connectWhatsAppFixture(db.sqlite, owner.id, { phone: '100200300' });
  const route = '/api/appointments';
  const created = await owner.call('POST', route, {
    contactName: 'Pessoa',
    contactPhone: '',
    serviceId: owner.serviceId,
    scheduledAt: '2030-01-07 09:00',
    professionalId: owner.professionalId,
  });
  assert.equal(created.status, 200);
  const { id } = (await created.json()) as { id: number };
  assert.ok(id > 0);
  assert.deepEqual(
    {
      ...db.sqlite
        .prepare('SELECT origin_channel,manual_channel_account_id FROM appointments WHERE id=?')
        .get(id),
    },
    { origin_channel: null, manual_channel_account_id: null },
  );

  await rejectForeignId('PATCH', route, { id, notes: 'Alterado' });
  await rejectForeignId('POST', route + '/attendance', { id, outcome: 'paid' });
  await rejectForeignId('DELETE', route, { id });
  await rejectForeignId('DELETE', route + '?id=' + id);
  assert.equal((await owner.call('DELETE', route + '?id=' + id)).status, 200);
});

test('Agendamento recusa serviço, profissional e conversa de outro negócio', async (t) => {
  const { db, env, owner, other, rejectForeignId } = await tenantAccessFixture(t);
  connectWhatsAppFixture(db.sqlite, owner.id, { phone: '100200300' });
  const conversation = await ensureConversation(
    env.DB,
    owner.id,
    'whatsapp',
    '100200300',
    '5511900000000',
  );
  const route = '/api/appointments';
  const booking = {
    contactName: 'Pessoa',
    serviceId: other.serviceId,
    scheduledAt: '2030-01-07 09:00',
    professionalId: other.professionalId,
  };
  await rejectForeignId('POST', route, { ...booking, serviceId: owner.serviceId });
  await rejectForeignId('POST', route, { ...booking, professionalId: owner.professionalId });
  await rejectForeignId('POST', route, { ...booking, conversationId: conversation.id });

  const created = await other.call('POST', route, booking);
  assert.equal(created.status, 200);
  const { id } = (await created.json()) as { id: number };
  assert.ok(id > 0);
  await rejectForeignId('PATCH', route, { id, professionalId: owner.professionalId });
});

test('Profissionais rejeitam edição, exclusão e vínculos com serviços de outro negócio', async (t) => {
  const { owner, other, rejectForeignId } = await tenantAccessFixture(t);
  const route = '/api/professionals';
  const id = owner.professionalId;
  const catalogScope = { mode: 'only', ids: [owner.serviceId] };

  await rejectForeignId('PATCH', route, { id, name: 'Alterado' });
  await rejectForeignId('DELETE', route, { id });
  await rejectForeignId('DELETE', route + '?id=' + id);
  await rejectForeignId('POST', route, { name: 'Profissional', catalogScope });
  await rejectForeignId('PATCH', route, { id: other.professionalId, catalogScope });
});

test('Bloqueio da Agenda de outro negócio não pode ser excluído', async (t) => {
  const { owner, rejectForeignId } = await tenantAccessFixture(t);
  const route = '/api/agenda/blocks';
  const block = {
    professionalId: owner.professionalId,
    startsAt: '2030-01-07T10:00',
    endsAt: '2030-01-07T11:00',
  };
  const created = await owner.call('POST', route, block);
  assert.equal(created.status, 201);
  const { id } = (await created.json()) as { id: number };
  assert.ok(id > 0);

  await rejectForeignId('DELETE', route, { id });
  assert.equal((await owner.call('DELETE', route, { id })).status, 200);
});
