import type { DatabaseSync } from 'node:sqlite';
import type {
  CatalogItem,
  ChannelAttendanceConfig,
  SupportedChannel,
} from '../../src/shared/types';

export type CatalogItemFixture = Omit<CatalogItem, 'checked'> & { checked?: boolean };

/** Grava os itens do catálogo do negócio de teste em `catalog_items` (substitui os anteriores). */
export function seedCatalogFixture(
  sqlite: DatabaseSync,
  tenantId: string,
  items: readonly CatalogItemFixture[],
) {
  sqlite.prepare('DELETE FROM catalog_items WHERE tenant_id = ?').run(tenantId);
  const insert = sqlite.prepare(`INSERT INTO catalog_items(
    id,tenant_id,kind,name,checked,duration,price,currency,note,category,pricing,modality,
    checkout_url,no_checkout_url,advance_payment,payment_methods_json,payment_instructions,
    fulfillment,position,revision
  ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  items.forEach((item, index) => {
    const id = item.id ?? `item-${index + 1}`;
    insert.run(
      id,
      tenantId,
      item.kind ?? 'service',
      item.name,
      item.checked === false ? 0 : 1,
      item.duration ?? null,
      item.price ?? null,
      item.currency ?? null,
      item.note ?? null,
      item.category ?? null,
      item.pricing ?? null,
      item.modality ?? null,
      item.checkout_url ?? null,
      item.no_checkout_url === true ? 1 : 0,
      item.advance_payment === true ? 1 : 0,
      item.payment_methods ? JSON.stringify(item.payment_methods) : null,
      item.payment_instructions ?? null,
      item.fulfillment ?? null,
      index,
      `fixture-${index + 1}`,
    );
  });
}

/** Grava a configuração de um canal do negócio de teste em `channel_settings`. */
export function seedChannelSettingsFixture(
  sqlite: DatabaseSync,
  tenantId: string,
  channel: SupportedChannel,
  settings: ChannelAttendanceConfig,
) {
  sqlite
    .prepare(`INSERT INTO channel_settings(
      tenant_id,channel,rule_id,allow_catalog_actions,typing_indicator_phone_id
    ) VALUES(?,?,?,?,?)
    ON CONFLICT(tenant_id,channel) DO UPDATE SET
      rule_id=excluded.rule_id,
      allow_catalog_actions=excluded.allow_catalog_actions,
      typing_indicator_phone_id=excluded.typing_indicator_phone_id`)
    .run(
      tenantId,
      channel,
      settings.rule_id ?? null,
      settings.allow_catalog_actions === true ? 1 : 0,
      settings.typing_indicator_phone_id ?? null,
    );
}
