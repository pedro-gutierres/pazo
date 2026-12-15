import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { tenantConfig } from '../../src/account';
import { registeredAttendance } from '../../src/app/attendance/attendance-registration';
import {
  advanceOrderStatus,
  getOrdersAttendanceState,
  listWorkspaceOrders,
  saveMenuOptionGroup,
  saveOrdersAttendanceConfig,
  saveOrdersDeliveryZone,
  seedOrdersAttendanceStatement,
  settleOrderCharge,
} from '../../src/app/workspace/orders';
import { getTenantById } from '../../src/app/workspace/tenant-repo';
import { loadBusinessAttendance } from '../../src/attendance';
import { parsePhotoImportDrafts } from '../../src/catalog/catalog-photo-import';
import { ensureConversation } from '../../src/channels';
import { listContactAddresses } from '../../src/contacts';
import { resolveInformedCharge } from '../../src/payments';
import type { OnlinePaymentPort } from '../../src/shared/online-payment-contract';
import { defaultOrdersAttendance } from '../../src/shared/orders-contract';
import { MockD1Database } from '../helpers/d1-mock';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';

async function createPizzeriaFixture() {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  const d1 = db as unknown as D1Database;

  const userId = Number(
    db.sqlite
      .prepare(
        `INSERT INTO users(tenant_id,email,password_hash,name,role) VALUES('pizza-1','dono@pizzaria.test','h','Carlos','user')`,
      )
      .run().lastInsertRowid,
  );
  db.sqlite
    .prepare(
      `INSERT INTO tenants(id,name,preset_id,niche_template,business_profile,owner_user_id)
       VALUES('pizza-1','Pizzaria Bella','orders_menu','pizzeria',?,?)`,
    )
    .run(JSON.stringify({ business_name: 'Pizzaria Bella', address: 'Rua Central, 10' }), userId);
  db.sqlite
    .prepare(
      `INSERT INTO business_people(tenant_id,name,user_id,active) VALUES('pizza-1','Carlos',?,1)`,
    )
    .run(userId);
  connectWhatsAppFixture(db.sqlite, 'pizza-1', { phone: '551199001122' });

  await seedOrdersAttendanceStatement(d1, 'pizza-1', 'pizzeria').run();
  await saveOrdersAttendanceConfig(d1, 'pizza-1', {
    ...defaultOrdersAttendance('pizzeria'),
    pix_key: 'pix@pizzariabella.com.br',
    pix_recipient_name: 'Pizzaria Bella Ltda',
    min_order_cents: 2500,
    max_concurrent_orders: 10,
  });

  db.sqlite
    .prepare(
      `INSERT INTO catalog_items(id,tenant_id,vertical,kind,name,category,available,price_cents,currency,price_type)
       VALUES('pizza-g','pizza-1','orders','physical','Pizza Grande','Pizzas',1,0,'BRL','by_option'),
             ('coca-2l','pizza-1','orders','physical','Coca-Cola 2L','Bebidas',1,1400,'BRL','fixed')`,
    )
    .run();

  await saveMenuOptionGroup(d1, 'pizza-1', {
    catalog_item_id: 'pizza-g',
    name: 'Sabores',
    min_select: 1,
    max_select: 2,
    allow_half_and_half: true,
    pricing_rule: 'max',
    options: [
      { name: 'Calabresa', price_cents: 5500, available: true },
      { name: 'Frango com Catupiry', price_cents: 6200, available: true },
      { name: 'Portuguesa', price_cents: 6000, available: true },
    ],
  });

  await saveMenuOptionGroup(d1, 'pizza-1', {
    catalog_item_id: 'pizza-g',
    name: 'Borda',
    min_select: 0,
    max_select: 1,
    allow_half_and_half: false,
    pricing_rule: 'sum',
    options: [
      { name: 'Cheddar', price_cents: 1000, available: true },
      { name: 'Catupiry', price_cents: 1200, available: true },
    ],
  });

  const zone = await saveOrdersDeliveryZone(d1, 'pizza-1', {
    name: 'Centro',
    fee_cents: 800,
    estimated_minutes: 40,
    active: true,
  });

  return { db, d1, userId, zone };
}

test('Pedidos E2E (produção): meio a meio, adicional, endereço salvo, troco e pagar na entrega vira pago', async () => {
  const { db, d1, userId } = await createPizzeriaFixture();
  const tenant = (await getTenantById(d1, 'pizza-1'))!;
  const rule = await loadBusinessAttendance(d1, tenant);
  assert.ok(rule);

  const reg = registeredAttendance(tenant, rule, tenantConfig(tenant), true);
  assert.ok(reg?.executeTool);
  assert.ok(reg.toolNames.includes('ver_cardapio'));
  assert.ok(reg.toolNames.includes('montar_pedido'));
  assert.ok(reg.toolNames.includes('definir_endereco_pedido'));
  assert.ok(reg.toolNames.includes('calcular_total_pedido'));
  assert.ok(reg.toolNames.includes('fechar_pedido'));
  assert.ok(reg.toolNames.includes('registrar_comprovante_pagamento'));

  const conv = await ensureConversation(
    d1,
    'pizza-1',
    'whatsapp',
    '551199001122',
    '5511988887777',
    'Ana',
  );
  const ctx = {
    db: d1,
    tenantId: 'pizza-1',
    channel: 'whatsapp',
    mode: 'production' as const,
    conversationId: conv.id,
    contactId: conv.contact_id,
    catalog: tenant.catalog,
    allowCatalogActions: true,
  };

  // 1. Consultar cardápio
  const menu = await reg.executeTool('ver_cardapio', {}, ctx);
  assert.ok(menu);
  assert.equal(menu.payload.ok, true);
  assert.equal((menu.payload.items as unknown[]).length, 2);
  assert.equal((menu.payload.delivery_zones as unknown[]).length, 1);

  // 2. Montar pedido: 1 Pizza Grande meia Calabresa (55) meia Frango (62) + Borda Cheddar (10) + 1 Coca 2L (14)
  // Pricing rule 'max' => max(5500, 6200) = 6200 + 1000 = 7200; + Coca 1400 => subtotal = 8600
  const cart = await reg.executeTool(
    'montar_pedido',
    {
      mode: 'replace',
      items: [
        {
          item_name: 'Pizza Grande',
          quantity: 1,
          selected_options: [
            { group_name: 'Sabores', option_name: 'Calabresa', half: true },
            { group_name: 'Sabores', option_name: 'Frango com Catupiry', half: true },
            { group_name: 'Borda', option_name: 'Cheddar' },
          ],
          notes: 'Sem cebola',
        },
        { item_name: 'Coca-Cola 2L', quantity: 1 },
      ],
    },
    ctx,
  );
  assert.equal(cart?.isError, undefined);
  assert.equal(cart?.payload.subtotal_cents, 8600);

  // 3. Definir endereço (salva em contact_addresses e casa com bairro Centro = taxa R$ 8,00)
  const addr = await reg.executeTool(
    'definir_endereco_pedido',
    {
      street: 'Rua das Flores',
      number: '123',
      neighborhood: 'Centro',
      reference: 'Portão azul',
    },
    ctx,
  );
  assert.ok(addr);
  assert.equal(addr.isError, undefined);
  assert.equal((addr.payload.delivery_zone as { fee_cents: number }).fee_cents, 800);
  const savedAddresses = await listContactAddresses(d1, 'pizza-1', conv.contact_id!);
  assert.equal(savedAddresses.length, 1);
  assert.equal(savedAddresses[0]?.street, 'Rua das Flores');

  // 4. Calcular total (8600 + 800 = 9400, troco para 10000)
  const calc = await reg.executeTool(
    'calcular_total_pedido',
    {
      fulfillment_type: 'delivery',
      payment_method: 'cash',
      change_for_cents: 10000,
    },
    ctx,
  );
  assert.equal(calc?.isError, undefined);
  assert.equal(calc?.payload.subtotal_cents, 8600);
  assert.equal(calc?.payload.delivery_fee_cents, 800);
  assert.equal(calc?.payload.total_cents, 9400);
  assert.match(String(calc?.payload.summary_text), /Troco para R\$ 100,00/);

  // 5. Fechar pedido
  const closed = await reg.executeTool(
    'fechar_pedido',
    {
      customer_name: 'Ana',
      customer_phone: '5511988887777',
    },
    ctx,
  );
  assert.equal(closed?.isError, undefined);
  assert.equal(closed?.payload.order_number, 1);
  assert.equal(closed?.payload.total_cents, 9400);

  const listed = await listWorkspaceOrders(d1, 'pizza-1');
  assert.equal(listed.total, 1);
  const order = listed.orders[0]!;
  assert.equal(order.status, 'new');
  assert.equal(order.payment_status, 'on_delivery');
  assert.equal(order.change_for_cents, 10000);
  assert.equal(order.items.length, 2);
  assert.equal(order.items[0]?.options.filter((o) => o.half).length, 2);

  // 6. Avançar status até Entregue: pagar na entrega vira pago automaticamente em orders e charges
  await advanceOrderStatus(d1, 'pizza-1', order.id, 'preparing', userId);
  await advanceOrderStatus(d1, 'pizza-1', order.id, 'out', userId);
  const doneOrder = await advanceOrderStatus(d1, 'pizza-1', order.id, 'done', userId);
  assert.equal(doneOrder.status, 'done');
  assert.equal(doneOrder.payment_status, 'paid');

  const chargeRow = db.sqlite
    .prepare(`SELECT status, amount_cents FROM charges WHERE tenant_id='pizza-1' AND subject_id=?`)
    .get(order.id) as { status: string; amount_cents: number };
  assert.equal(chargeRow.status, 'confirmed');
  assert.equal(chargeRow.amount_cents, 9400);
});

test('Pagamentos nível 0 em Pedidos: comprovante Pix marca informado, bloqueia código repetido e dono confirma', async () => {
  const { d1, userId } = await createPizzeriaFixture();
  const tenant = (await getTenantById(d1, 'pizza-1'))!;
  const rule = await loadBusinessAttendance(d1, tenant);
  const reg = registeredAttendance(tenant, rule, tenantConfig(tenant), true)!;

  const conv = await ensureConversation(
    d1,
    'pizza-1',
    'whatsapp',
    '551199001122',
    '5511977776666',
    'Bruno',
  );
  const ctx = {
    db: d1,
    tenantId: 'pizza-1',
    channel: 'whatsapp',
    mode: 'production' as const,
    conversationId: conv.id,
    contactId: conv.contact_id,
    catalog: tenant.catalog,
    allowCatalogActions: true,
  };

  // Fecha pedido #1 no Pix (retirada: 1 Pizza Calabresa 5500)
  const closed1 = await reg.executeTool!(
    'fechar_pedido',
    {
      customer_name: 'Bruno',
      fulfillment_type: 'pickup',
      payment_method: 'pix',
      items: [
        {
          item_name: 'Pizza Grande',
          quantity: 1,
          selected_options: [{ group_name: 'Sabores', option_name: 'Calabresa' }],
        },
      ],
    },
    ctx,
  );
  assert.equal(closed1?.isError, undefined);
  const order1Id = String(closed1?.payload.order_id);

  // Cliente envia comprovante Pix válido
  const proof1 = await reg.executeTool!(
    'registrar_comprovante_pagamento',
    {
      order_id: order1Id,
      is_receipt: true,
      amount_cents: 5500,
      recipient_name: 'Pizzaria Bella Ltda',
      paid_at: new Date().toISOString(),
      reference_code: 'E12345678202612071830ABC',
    },
    ctx,
  );
  assert.equal(proof1?.isError, undefined);
  assert.equal(proof1?.payload.status, 'informed');
  assert.match(String(proof1?.payload.message), /NUNCA diga que o pagamento foi confirmado/i);

  const afterProof = (await listWorkspaceOrders(d1, 'pizza-1')).orders[0]!;
  assert.equal(afterProof.payment_status, 'informed');
  assert.equal(afterProof.proof?.charge_status, 'informed');
  assert.equal(afterProof.proof?.proof_reference, 'E12345678202612071830ABC');

  // Segundo pedido tentando reutilizar o mesmo código E2E é recusado
  const closed2 = await reg.executeTool!(
    'fechar_pedido',
    {
      customer_name: 'Bruno',
      fulfillment_type: 'pickup',
      payment_method: 'pix',
      items: [
        {
          item_name: 'Pizza Grande',
          quantity: 1,
          selected_options: [{ group_name: 'Sabores', option_name: 'Calabresa' }],
        },
      ],
    },
    ctx,
  );
  const order2Id = String(closed2?.payload.order_id);
  const duplicateProof = await reg.executeTool!(
    'registrar_comprovante_pagamento',
    {
      order_id: order2Id,
      is_receipt: true,
      amount_cents: 5500,
      recipient_name: 'Pizzaria Bella Ltda',
      paid_at: new Date().toISOString(),
      reference_code: 'E12345678202612071830ABC',
    },
    ctx,
  );
  assert.equal(duplicateProof?.isError, true);
  assert.equal(duplicateProof?.payload.error, 'duplicate_reference');

  // Dono confirma com um toque -> cobrança confirmada + pedido pago
  const resolved = await resolveInformedCharge(d1, {
    tenantId: 'pizza-1',
    id: afterProof.proof!.charge_id,
    confirm: true,
    actor: { id: userId, name: 'Carlos' },
  });
  assert.equal(resolved.confirmed, true);
  await settleOrderCharge(d1, 'pizza-1', order1Id, resolved.confirmed ? 'paid' : 'pending');

  const paidOrder = (await listWorkspaceOrders(d1, 'pizza-1')).orders.find(
    (o) => o.id === order1Id,
  )!;
  assert.equal(paidOrder.payment_status, 'paid');
});

test('Pedidos no simulador valida e calcula sem gravar pedido real no banco', async () => {
  const { d1 } = await createPizzeriaFixture();
  const tenant = (await getTenantById(d1, 'pizza-1'))!;
  const rule = await loadBusinessAttendance(d1, tenant);
  const reg = registeredAttendance(tenant, rule, tenantConfig(tenant), true)!;

  const simOut = await reg.executeTool!(
    'fechar_pedido',
    {
      fulfillment_type: 'delivery',
      delivery_zone: 'Centro',
      delivery_address_text: 'Rua Teste, 50, Centro',
      payment_method: 'cash',
      change_for_cents: 10000,
      items: [
        {
          item_name: 'Pizza Grande',
          quantity: 1,
          selected_options: [
            { group_name: 'Sabores', option_name: 'Calabresa', half: true },
            { group_name: 'Sabores', option_name: 'Portuguesa', half: true },
          ],
        },
      ],
    },
    {
      db: d1,
      tenantId: 'pizza-1',
      channel: 'whatsapp',
      mode: 'simulation',
      catalog: tenant.catalog,
      allowCatalogActions: true,
    },
  );
  assert.equal(simOut?.isError, undefined);
  assert.equal(simOut?.payload.simulated, true);
  assert.equal(simOut?.payload.total_cents, 6800); // max(5500, 6000) + 800

  const persisted = await listWorkspaceOrders(d1, 'pizza-1');
  assert.equal(persisted.total, 0);
});

test('Padrões de encomenda e leitura de foto com grupos de opções', async () => {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  const d1 = db as unknown as D1Database;
  db.sqlite
    .prepare(
      `INSERT INTO tenants(id,name,preset_id,niche_template) VALUES('cake-1','Doces Ana','orders_menu','bakery_confections')`,
    )
    .run();
  const state = await getOrdersAttendanceState(d1, 'cake-1', 'bakery_confections');
  assert.equal(state.attendance.pre_order_enabled, true);
  assert.equal(state.attendance.pre_order_deposit_percent, 50);

  const drafts = parsePhotoImportDrafts(
    JSON.stringify({
      items: [
        {
          name: 'Pizza Grande',
          description: '8 fatias',
          category: 'Pizzas',
          price_cents: null,
          option_groups: [
            {
              name: 'Sabores',
              min_select: 1,
              max_select: 2,
              allow_half_and_half: true,
              pricing_rule: 'max',
              options: [
                { name: 'Calabresa', price_cents: 5500 },
                { name: 'Marguerita', price_cents: 5200 },
              ],
            },
          ],
        },
      ],
    }),
  );
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0]?.option_groups?.length, 1);
  assert.equal(drafts[0]?.option_groups?.[0]?.allow_half_and_half, true);
  assert.equal(drafts[0]?.option_groups?.[0]?.options.length, 2);
});

function fakePixPort(fail = false) {
  const asked: Array<{
    payerEmail: string;
    amountCents: number;
    payerName?: string | null;
    items?: unknown;
  }> = [];
  const port: OnlinePaymentPort = {
    validityMinutes: () => 30,
    requestLink: async () => null,
    requestPix: async (input) => {
      asked.push({
        payerEmail: input.payerEmail,
        amountCents: input.amountCents,
        payerName: input.payerName,
        items: input.items,
      });
      if (fail) return null;
      return {
        code: '00020126580014br.gov.bcb.pix-teste6304B70B',
        amountCents: input.amountCents,
        expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
        validFor: '30 minutos',
      };
    },
  };
  return { port, asked };
}

async function pixOrderContext(fail = false) {
  const fixture = await createPizzeriaFixture();
  const tenant = (await getTenantById(fixture.d1, 'pizza-1'))!;
  const rule = await loadBusinessAttendance(fixture.d1, tenant);
  const reg = registeredAttendance(tenant, rule, tenantConfig(tenant), true)!;
  const conv = await ensureConversation(
    fixture.d1,
    'pizza-1',
    'whatsapp',
    '551199001122',
    '5511955554444',
    'Ana',
  );
  const pix = fakePixPort(fail);
  const ctx = {
    db: fixture.d1,
    tenantId: 'pizza-1',
    channel: 'whatsapp',
    mode: 'production' as const,
    conversationId: conv.id,
    contactId: conv.contact_id,
    catalog: tenant.catalog,
    allowCatalogActions: true,
    onlinePayment: pix.port,
  };
  const close = (extra: Record<string, unknown> = {}) =>
    reg.executeTool!(
      'fechar_pedido',
      {
        customer_name: 'Ana',
        fulfillment_type: 'pickup',
        payment_method: 'pix',
        items: [
          {
            item_name: 'Pizza Grande',
            quantity: 1,
            selected_options: [{ group_name: 'Sabores', option_name: 'Calabresa' }],
          },
        ],
        ...extra,
      },
      ctx,
    );
  const count = () =>
    Number(
      (fixture.db.sqlite.prepare('SELECT count(*) AS n FROM orders').get() as { n: number }).n,
    );
  const email = () =>
    (
      fixture.db.sqlite.prepare('SELECT email FROM contacts WHERE id=?').get(conv.contact_id) as {
        email: string | null;
      }
    ).email;
  const replied = (body: string) =>
    fixture.db.sqlite
      .prepare(
        `INSERT INTO messages(tenant_id,channel,conversation_id,external_contact_id,direction,body)
         VALUES ('pizza-1','whatsapp',?,'5511955554444','out',?)`,
      )
      .run(conv.id, body);
  const summarize = () =>
    reg.executeTool!(
      'calcular_total_pedido',
      {
        fulfillment_type: 'pickup',
        payment_method: 'pix',
        items: [
          {
            item_name: 'Pizza Grande',
            quantity: 1,
            selected_options: [{ group_name: 'Sabores', option_name: 'Calabresa' }],
          },
        ],
      },
      ctx,
    );
  return { close, count, email, pix, replied, summarize, db: fixture.db };
}

test('Pedidos com Mercado Pago: sem e-mail a IA pede antes de registrar', async () => {
  const { close, count, pix } = await pixOrderContext();
  const result = await close();
  assert.equal(result?.payload.error, 'email_required');
  assert.equal(count(), 0);
  assert.equal(pix.asked.length, 0);
});

test('Pedidos com Mercado Pago: e-mail inválido é pedido de novo', async () => {
  const { close, count } = await pixOrderContext();
  const result = await close({ customer_email: 'ana arroba gmail' });
  assert.equal(result?.payload.error, 'email_invalid');
  assert.equal(count(), 0);
});

test('Pedidos com Mercado Pago: e-mail novo vai para o contato e o Pix sai em mensagem separada', async () => {
  const { close, email, pix, db } = await pixOrderContext();
  const result = await close({ customer_email: ' Ana@Gmail.com ' });
  assert.equal(result?.isError, undefined);
  assert.equal(email(), 'ana@gmail.com');
  assert.deepEqual(pix.asked, [
    {
      payerEmail: 'ana@gmail.com',
      amountCents: 5500,
      payerName: 'Ana',
      // O Mercado Pago recebe cada item do pedido, com quantidade e preço unitário.
      items: [{ title: 'Pizza Grande', description: 'Calabresa', quantity: 1, unitCents: 5500 }],
    },
  ]);
  assert.equal(result?.separateMessage, '00020126580014br.gov.bcb.pix-teste6304B70B');
  assert.equal(JSON.stringify(result?.payload).includes('000201'), false);
  assert.equal(result?.payload.payment_valid_for, '30 minutos');
  const order = db.sqlite.prepare('SELECT status FROM orders').get() as { status: string };
  assert.equal(order.status, 'awaiting_payment');
});

test('Pedidos com Mercado Pago: segundo pedido usa o e-mail salvo sem perguntar', async () => {
  const { close, pix } = await pixOrderContext();
  await close({ customer_email: 'ana@gmail.com' });
  const second = await close({ customer_name: '' });
  assert.equal(second?.payload.error, undefined);
  // Sem nome na fala, vai o nome do contato.
  assert.equal(pix.asked.at(-1)?.payerName, 'Ana');
  assert.equal(pix.asked.at(-1)?.payerEmail, 'ana@gmail.com');
  assert.ok(second?.separateMessage);
});

test('Pedidos com Mercado Pago: Pix que não sai cai para a chave do negócio', async () => {
  const failing = await pixOrderContext(true);
  const result = await failing.close({ customer_email: 'ana@gmail.com' });
  assert.equal(result?.separateMessage, undefined);
  assert.equal(result?.payload.pix_key, 'pix@pizzariabella.com.br');
  const order = failing.db.sqlite.prepare('SELECT status FROM orders').get() as { status: string };
  assert.equal(order.status, 'new');

  // Cliente que não quer passar e-mail também vai para a chave, sem chamar o Mercado Pago.
  const declined = await pixOrderContext();
  declined.replied('Pra gerar o Pix, me passa seu e-mail?');
  const other = await declined.close({ email_declined: true });
  assert.equal(other?.payload.pix_key, 'pix@pizzariabella.com.br');
  assert.equal(declined.pix.asked.length, 0);
});

test('Pedidos com Mercado Pago: recusa do e-mail sem a IA ter pedido não pula o Pix', async () => {
  const { close, replied, pix } = await pixOrderContext();
  replied('Pedido montado. Confere o resumo?');
  const result = await close({ email_declined: true });
  assert.equal(result?.payload.error, 'email_required');
  assert.equal(pix.asked.length, 0);
});

test('Pedidos com Mercado Pago: o resumo do Pix já pede o e-mail, sem oferecer recusa', async () => {
  const { summarize, close } = await pixOrderContext();
  const first = await summarize();
  assert.match(String(first?.payload.message), /e-mail/);
  assert.match(String(first?.payload.message), /sem oferecer a opção de não passar/);

  await close({ customer_email: 'ana@gmail.com' });
  const next = await summarize();
  assert.doesNotMatch(String(next?.payload.message), /e-mail/);
});
