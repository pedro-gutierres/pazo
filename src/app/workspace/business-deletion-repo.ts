import { eraseAccountBusiness } from '../../account';
import { eraseAgendaBusiness } from '../../agenda';
import { eraseAttendanceBusiness } from '../../attendance';
import { eraseCatalogBusiness } from '../../catalog';
import { eraseChannelsBusiness, eraseWhatsAppBusiness } from '../../channels';
import { eraseContactsBusiness } from '../../contacts';
import { eraseCrmBusiness } from '../../crm';
import { eraseIntegrationsBusiness } from '../../integrations';
import { erasePaymentsBusiness } from '../../payments';
import { eraseRulesBusiness } from '../../rules';
import { verticalBusinessErasers } from '../runtime/verticals-registry';

/**
 * Tudo o que se apaga de um negócio, na ordem em que o banco aceita: quem aponta para algo sai
 * antes dele. O histórico de cobrança do plano fica, e por isso a linha do negócio também.
 */
export function businessErasure(db: D1Database, tenantId: string): D1PreparedStatement[] {
  return [
    ...eraseCrmBusiness(db, tenantId),
    ...erasePaymentsBusiness(db, tenantId),
    ...verticalBusinessErasers.flatMap((erase) => erase(db, tenantId)),
    ...eraseAgendaBusiness(db, tenantId),
    ...eraseAttendanceBusiness(db, tenantId),
    ...eraseRulesBusiness(db, tenantId),
    ...eraseWhatsAppBusiness(db, tenantId),
    ...eraseChannelsBusiness(db, tenantId),
    ...eraseCatalogBusiness(db, tenantId),
    ...eraseContactsBusiness(db, tenantId),
    ...eraseIntegrationsBusiness(db, tenantId),
    ...eraseAccountBusiness(db, tenantId),
  ];
}

/** Apaga tudo de uma vez: ou o negócio inteiro sai, ou nada sai. */
export async function eraseBusinessData(db: D1Database, tenantId: string) {
  await db.batch(businessErasure(db, tenantId));
}
