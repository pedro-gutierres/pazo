import type { DatabaseSync } from 'node:sqlite';
import { parseCatalogPriceToCents } from '../../src/catalog';
import type {
  CatalogItem,
  ChannelAttendanceConfig,
  SupportedChannel,
} from '../../src/shared/types';

export type CatalogItemFixture = Omit<CatalogItem, 'checked'> & { checked?: boolean };

/** Grava os itens do catálogo do negócio de teste em `catalog_items` e detalhes da vertical (substitui os anteriores). */
export function seedCatalogFixture(
  sqlite: DatabaseSync,
  tenantId: string,
  items: readonly CatalogItemFixture[],
) {
  sqlite.prepare('DELETE FROM catalog_items WHERE tenant_id = ?').run(tenantId);
  const insertCommon = sqlite.prepare(`INSERT INTO catalog_items(
    id,tenant_id,vertical,kind,name,category,note,photo_media_id,available,
    price_cents,currency,price_type,position,revision
  ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const insertServiceDetail = sqlite.prepare(`INSERT INTO agenda_service_details(
    tenant_id,item_id,duration,modality,advance_payment,payment_methods_json,payment_instructions
  ) VALUES(?,?,?,?,?,?,?)`);
  const insertProductDetail = sqlite.prepare(`INSERT INTO store_product_details(
    tenant_id,item_id,checkout_url,no_checkout_url,payment_instructions,fulfillment
  ) VALUES(?,?,?,?,?,?)`);

  items.forEach((item, index) => {
    const id = item.id ?? `item-${index + 1}`;
    const kind = item.kind ?? 'service';
    const isService = kind === 'service';
    const vertical = item.vertical ?? (isService ? 'agenda' : 'store');
    const priceCents =
      item.pricing === 'free'
        ? 0
        : typeof item.price_cents === 'number'
          ? item.price_cents
          : parseCatalogPriceToCents(item.price);
    const priceType =
      item.price_type ?? (item.pricing === 'free' || item.pricing === 'paid' ? 'fixed' : 'quote');

    insertCommon.run(
      id,
      tenantId,
      vertical,
      kind,
      item.name,
      item.category ?? null,
      item.note ?? null,
      item.photo_media_id ?? null,
      item.checked === false ? 0 : 1,
      priceCents,
      item.currency ?? null,
      priceType,
      index,
      `fixture-${index + 1}`,
    );

    if (isService) {
      insertServiceDetail.run(
        tenantId,
        id,
        item.duration ?? null,
        item.modality ?? null,
        item.advance_payment === true ? 1 : 0,
        item.payment_methods ? JSON.stringify(item.payment_methods) : null,
        item.payment_instructions ?? null,
      );
    } else {
      insertProductDetail.run(
        tenantId,
        id,
        item.checkout_url ?? null,
        item.no_checkout_url === true ? 1 : 0,
        item.payment_instructions ?? null,
        item.fulfillment ?? null,
      );
    }
  });
}

/** Grava a configuração de atendimento e digitação de um canal de teste. */
export function seedChannelSettingsFixture(
  sqlite: DatabaseSync,
  tenantId: string,
  channel: SupportedChannel,
  settings: ChannelAttendanceConfig,
) {
  sqlite
    .prepare(`INSERT INTO consultive_channel_rules(tenant_id,channel,rule_id,allow_catalog_actions)
      VALUES(?,?,?,?)
      ON CONFLICT(tenant_id,channel) DO UPDATE SET
        rule_id=excluded.rule_id,allow_catalog_actions=excluded.allow_catalog_actions`)
    .run(
      tenantId,
      channel,
      settings.rule_id ?? null,
      Number(settings.allow_catalog_actions === true),
    );
  sqlite
    .prepare(`INSERT INTO channel_settings(tenant_id,channel,typing_indicator_phone_id)
      VALUES(?,?,?) ON CONFLICT(tenant_id,channel) DO UPDATE SET
        typing_indicator_phone_id=excluded.typing_indicator_phone_id`)
    .run(tenantId, channel, settings.typing_indicator_phone_id ?? null);
}
