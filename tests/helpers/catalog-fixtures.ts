import type { DatabaseSync } from 'node:sqlite';
import { parseCatalogPriceToCents } from '../../src/catalog';
import type {
  CatalogItem,
  ChannelAttendanceConfig,
  SupportedChannel,
} from '../../src/shared/types';

export type CatalogItemFixture = Omit<CatalogItem, 'checked'> & {
  checked?: boolean;
};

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
    tenant_id,item_id,duration,modality,deposit_percent,payment_methods_json,payment_instructions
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
        item.deposit_percent ?? 0,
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

/** Grava a configuração de atendimento (perfil padrão) e digitação (conta conectada) de teste. */
export function seedChannelSettingsFixture(
  sqlite: DatabaseSync,
  tenantId: string,
  channel: SupportedChannel,
  settings: ChannelAttendanceConfig & {
    rule_id?: string | null;
    allow_catalog_actions?: boolean;
    typing_indicator_phone_id?: string | null;
    attendance_id?: string;
    channel_account_id?: number;
  },
) {
  const attendanceId = settings.attendance_id ?? 'default';
  if (settings.rule_id) {
    sqlite
      .prepare(`INSERT INTO consultive_attendance_rules(tenant_id,attendance_id,rule_id,allow_catalog_actions)
        VALUES(?,?,?,?)
        ON CONFLICT(tenant_id,attendance_id) DO UPDATE SET
          rule_id=excluded.rule_id,allow_catalog_actions=excluded.allow_catalog_actions`)
      .run(
        tenantId,
        attendanceId,
        settings.rule_id,
        Number(settings.allow_catalog_actions === true),
      );
  }
  const accountId =
    settings.channel_account_id ??
    (
      sqlite
        .prepare(
          `SELECT id FROM channel_accounts
           WHERE tenant_id=? AND channel=? AND (? IS NULL OR external_account_id=?)
           ORDER BY (status='connected') DESC, id ASC LIMIT 1`,
        )
        .get(
          tenantId,
          channel,
          settings.typing_indicator_phone_id ?? null,
          settings.typing_indicator_phone_id ?? null,
        ) as { id: number } | undefined
    )?.id;
  if (
    accountId &&
    (settings.typing_indicator !== undefined || settings.typing_indicator_phone_id !== undefined)
  ) {
    const enabled =
      settings.typing_indicator === true || Boolean(settings.typing_indicator_phone_id);
    sqlite
      .prepare(
        `INSERT INTO channel_settings(tenant_id,channel_account_id,typing_indicator)
         VALUES(?,?,?) ON CONFLICT(tenant_id,channel_account_id) DO UPDATE SET
           typing_indicator=excluded.typing_indicator, revision=channel_settings.revision+1`,
      )
      .run(tenantId, accountId, Number(enabled));
  }
}
