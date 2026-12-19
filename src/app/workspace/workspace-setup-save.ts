// Grava a resposta de cada passo do Início onde ela mora de verdade (catálogo, equipe, Pedidos,
// perfil do negócio) e, no fim, liga a IA. Responder de novo só muda o que ficou diferente.

import { getUserById } from '../../account';
import { modifyProfessional, registerProfessional } from '../../agenda';
import { DEFAULT_ATTENDANCE_PROFILE_ID, getAttendanceProfile } from '../../attendance';
import {
  type CatalogItemInput,
  deleteCatalogItem,
  listCatalog,
  saveCatalogItem,
} from '../../catalog';
import {
  createRule,
  loadConsultiveRuleForProfile,
  type ResolvedRule,
  ruleVersion,
  updateRuleAndPause,
  validateRuleDefinition,
} from '../../rules';
import { BUSINESS_PRESETS, offerPageForm, type PresetId } from '../../shared/business-presets';
import { AppError } from '../../shared/errors';
import { suggestedOfferKey } from '../../shared/niche-packs';
import { defaultQuoteQuestions } from '../../shared/quotes-contract';
import {
  type SetupHours,
  sameSetupHours,
  setupHoursToSchedule,
  setupSteps,
} from '../../shared/setup-steps';
import type { CatalogItem, Env, StoredCatalogItem, Tenant } from '../../shared/types';
import {
  reviewAccountActivation,
  toggleAccountActivation,
} from '../attendance/attendance-activation';
import { putAttendanceBinding, putProfileConsultiveRule } from '../attendance/attendance-profiles';
import {
  getAttendanceSelection,
  saveAttendanceSelection,
} from '../attendance/attendance-selection';
import { attendanceSnapshot, sameAttendanceSnapshot } from '../attendance/attendance-snapshot';
import { buildCatalogDetailStatements, catalogReferencingSql } from '../attendance/catalog-details';
import { ordersOperations, quotesOperations } from '../runtime/verticals-registry';
import { saveBusinessSettings } from './business-settings';
import { loadWorkspaceAccess } from './onboarding';
import { getTenantById } from './tenant-repo';
import { loadWorkspaceHome } from './workspace-home';
import type { WorkspaceHome } from './workspace-home-contract';
import { hasPreparedAgenda } from './workspace-readiness';
import { offerRow, setupChannels, setupItems, setupPack, setupPeople } from './workspace-setup';
import type { SetupStepInput } from './workspace-setup-contract';

type StepInput<Kind extends SetupStepInput['kind']> = Extract<SetupStepInput, { kind: Kind }>;

/** Quantas ofertas a IA apresenta de início; as outras ela responde pelo catálogo. */
const MAX_PRESENTED = 10;

const CHANNEL_NAMES = { whatsapp: 'WhatsApp', instagram: 'Instagram' } as const;

const invalid = (message: string) => new AppError(400, undefined, message);
const sameText = (a: string, b: string) =>
  a.trim().toLocaleLowerCase('pt-BR') === b.trim().toLocaleLowerCase('pt-BR');
const cents = (price: string) => Math.round(Number(price.replace(',', '.') || 0) * 100);

async function reload(db: D1Database, tenant: Tenant): Promise<Tenant> {
  const fresh = await getTenantById(db, tenant.id);
  if (!fresh) throw new AppError(404, undefined, 'Negócio não encontrado.');
  return fresh;
}

async function setupHome(env: Env, tenant: Tenant, userId: number): Promise<WorkspaceHome> {
  const home = await loadWorkspaceHome(env, tenant, userId, true);
  if (!home.setup)
    throw new AppError(409, undefined, 'A IA já atende neste negócio. Recarregue a página.');
  return home;
}

export async function saveWorkspaceSetup(
  env: Env,
  tenant: Tenant,
  userId: number,
  input: SetupStepInput,
): Promise<WorkspaceHome> {
  const { preset_id: presetId, setup } = await setupHome(env, tenant, userId);
  const db = env.DB;
  const steps = setupSteps(presetId, tenant.niche_template);
  if (!steps.some((step) => step.kind === input.kind))
    throw invalid('Este passo não faz parte deste negócio.');
  switch (input.kind) {
    case 'channels':
      await saveBusinessSettings(db, tenant, userId, {
        config: { contact_channels: input.choice },
      });
      break;
    case 'offers':
      await saveOffers(db, tenant, presetId, userId, input);
      break;
    case 'schedule':
      await saveSchedule(db, tenant, userId, input, setup!.hours);
      break;
    case 'delivery':
      await saveDelivery(db, tenant, input);
      break;
    case 'lead_questions':
      await saveLeadQuestions(db, tenant, userId, input.questions);
      break;
    case 'questions':
      if (input.hours && !steps.some((step) => step.hours))
        throw invalid('Este passo não faz parte deste negócio.');
      if (input.deposit) {
        if (!steps.some((step) => step.deposit))
          throw invalid('Este passo não faz parte deste negócio.');
        await saveDeposit(db, tenant, input.deposit);
      }
      await saveBusinessSettings(db, tenant, userId, {
        config: {
          niche_answers: input.answers,
          ...(input.hours && !sameSetupHours(setup!.hours, input.hours)
            ? { hours_mode: 'scheduled', schedule_days: setupHoursToSchedule(input.hours) }
            : {}),
        },
      });
  }
  return loadWorkspaceHome(env, await reload(db, tenant), userId, true);
}

type Offer = StepInput<'offers'>['offers'][number];

/** Os campos do cadastro para a resposta do passo; o resto do item fica como está. */
function offerInput(
  tenant: Tenant,
  presetId: PresetId,
  offer: Offer,
  before: CatalogItem | undefined,
  fulfillment: string | undefined,
): CatalogItemInput {
  const page = BUSINESS_PRESETS[presetId].offerPages[0]!;
  const form = offerPageForm(page);
  const pack = setupPack(tenant, presetId);
  const suggestion = pack.suggestedOffers.find(
    (entry) => suggestedOfferKey(pack.id, entry) === (offer.key ?? before?.suggestion_key),
  );
  const priced = cents(offer.price) > 0;
  const common = {
    page: page.page,
    name: offer.name,
    note: offer.note ?? before?.note ?? '',
    price: priced ? offer.price : '',
    currency: 'BRL' as const,
    category: before?.category ?? suggestion?.category ?? '',
    checked: true,
    ...(offer.key ? { suggestion_key: offer.key } : {}),
  };
  switch (form) {
    case 'service':
      return {
        ...common,
        kind: 'service',
        duration: String(Number.parseInt(before?.duration ?? suggestion?.duration ?? '', 10) || 60),
        modality: before?.modality ?? 'presencial',
        ...(priced
          ? { pricing: 'paid', price_type: offer.from ? 'from' : 'fixed' }
          : offer.unpriced === 'free'
            ? { pricing: 'free' }
            : { price_type: 'quote' }),
        ...(before ? {} : { return_after_days: suggestion?.return_after_days }),
      };
    case 'quote_service':
      return {
        ...common,
        price_type: priced ? 'from' : 'quote',
        ...(before ? {} : { questions: [...defaultQuoteQuestions(tenant.niche_template)] }),
      };
    case 'order_item':
      return { ...common, price_type: priced || !offer.unpriced ? 'fixed' : 'by_option' };
    case 'product':
      return {
        ...common,
        kind: offer.digital ? 'digital' : 'physical',
        pricing: priced || !offer.unpriced ? 'paid' : 'free',
        checkout_url: offer.link ?? '',
        fulfillment: fulfillment ?? before?.fulfillment ?? '',
      };
  }
}

/** Confere a lista inteira antes de gravar o primeiro item: nada fica pela metade. */
function checkOffers(presetId: PresetId, { offers, fulfillment }: StepInput<'offers'>) {
  const form = offerPageForm(BUSINESS_PRESETS[presetId].offerPages[0]!);
  for (const [index, offer] of offers.entries()) {
    if (offers.findIndex((other) => sameText(other.name, offer.name)) !== index)
      throw invalid(`${offer.name} aparece duas vezes.`);
    if ((form === 'order_item' || form === 'product') && !offer.unpriced && cents(offer.price) <= 0)
      throw invalid(`Escreva o preço de ${offer.name}.`);
    if (form !== 'product') continue;
    if (!offer.note) throw invalid(`Conte em uma frase o que é ${offer.name}.`);
    if (!/^https?:\/\/\S+\.\S+$/.test(offer.link ?? ''))
      throw invalid(`Cole o link de compra de ${offer.name}.`);
    if (offer.digital && !fulfillment?.trim())
      throw invalid('Conte como a pessoa recebe depois de pagar.');
  }
}

const sameOffer = (item: StoredCatalogItem, offer: Offer, fulfillment?: string) => {
  const row = offerRow(item);
  return (
    row.name === offer.name &&
    cents(row.price) === cents(offer.price) &&
    Boolean(row.from) === Boolean(offer.from) &&
    (row.note ?? '') === (offer.note ?? '') &&
    (row.link ?? '') === (offer.link ?? '') &&
    Boolean(row.digital) === Boolean(offer.digital) &&
    (fulfillment === undefined || fulfillment === (item.fulfillment ?? ''))
  );
};

async function saveOffers(
  db: D1Database,
  start: Tenant,
  presetId: PresetId,
  userId: number,
  input: StepInput<'offers'>,
): Promise<void> {
  checkOffers(presetId, input);
  let tenant = start;
  const kept = new Set<string>();
  for (const offer of input.offers) {
    const items = setupItems(tenant, presetId);
    const before =
      items.find((item) => item.id === offer.id) ??
      items.find((item) => sameText(item.name, offer.name));
    if (before && sameOffer(before, offer, input.fulfillment)) {
      kept.add(before.id);
      continue;
    }
    const { revision } = await listCatalog(db, tenant);
    const saved = await saveCatalogItem({
      db,
      tenant,
      ...(before ? { itemId: before.id } : {}),
      isUpdate: Boolean(before),
      input: { ...offerInput(tenant, presetId, offer, before, input.fulfillment), revision },
      buildDetailStatements: (item, next) =>
        buildCatalogDetailStatements(db, tenant.id, item, next),
      referencingSql: catalogReferencingSql(),
    });
    kept.add(saved.item.id);
    tenant = await reload(db, tenant);
  }
  await presentOffers(db, tenant, presetId, userId, kept);
  for (const { id } of setupItems(tenant, presetId)) {
    if (kept.has(id)) continue;
    const { revision } = await listCatalog(db, tenant);
    await deleteCatalogItem({
      db,
      tenant,
      itemId: id,
      revision,
      referencingSql: catalogReferencingSql(),
    });
    tenant = await reload(db, tenant);
  }
}

/** Deixa a IA apresentar as ofertas dos passos: as já escolhidas continuam e as novas entram. */
async function presentOffers(
  db: D1Database,
  tenant: Tenant,
  presetId: PresetId,
  userId: number,
  kept?: ReadonlySet<string>,
): Promise<void> {
  const { vertical } = tenant;
  if (vertical !== 'agenda' && vertical !== 'store') return;
  // Sem horários ninguém faz o serviço ainda; o passo dos horários volta aqui.
  if (vertical === 'agenda' && !hasPreparedAgenda(tenant)) return;
  const current = await getAttendanceSelection(db, tenant);
  const selected =
    current?.vertical === 'agenda'
      ? current.service_ids
      : current?.vertical === 'store'
        ? current.products.map((product) => product.id)
        : [];
  const items = setupItems(tenant, presetId).map((item) => item.id);
  const wanted = [...new Set([...selected, ...items])]
    .filter((id) => items.includes(id) && (!kept || kept.has(id)))
    .slice(0, MAX_PRESENTED);
  if (!wanted.length || (current && JSON.stringify(wanted) === JSON.stringify(selected))) return;
  const updated_at = current?.updated_at ?? null;
  await saveAttendanceSelection(
    db,
    tenant,
    vertical === 'agenda'
      ? {
          vertical,
          updated_at,
          service_ids: wanted,
          delay_tolerance: current?.vertical === 'agenda' ? (current.delay_tolerance ?? '') : '',
          allow_catalog_actions: current ? current.allow_catalog_actions : true,
        }
      : {
          vertical,
          updated_at,
          products: wanted.map(
            (id) =>
              (current?.vertical === 'store' &&
                current.products.find((product) => product.id === id)) || { id },
          ),
          allow_catalog_actions: current ? current.allow_catalog_actions : true,
        },
    userId,
  );
}

async function saveSchedule(
  db: D1Database,
  tenant: Tenant,
  userId: number,
  { others, hours }: StepInput<'schedule'>,
  current: SetupHours | null,
): Promise<void> {
  if (others.some((name, index) => others.findIndex((other) => sameText(other, name)) !== index))
    throw invalid('Tem um nome repetido na equipe.');
  const schedule = {
    workingDays: [...new Set(hours.days)].sort((a, b) => a - b),
    startHour: hours.start,
    endHour: hours.end,
  };
  const [me, ...team] = await setupPeople(db, tenant.id);
  const owner = me?.name ?? (await getUserById(db, userId))?.name?.trim() ?? '';
  if (others.some((name) => sameText(name, owner)))
    throw invalid('Você já está na equipe. Coloque só as outras pessoas.');
  // Horário igual não passa por cima de um dia ajustado na Agenda.
  const changed = !sameSetupHours(current, { ...hours, days: schedule.workingDays });
  const apply = async (id: number) => {
    if (changed) await modifyProfessional(db, tenant, { id, ...schedule, dailyHoursJson: null });
  };
  if (me) await apply(me.id);
  else await registerProfessional(db, tenant, { name: owner || 'Eu', ...schedule });
  for (const person of team) {
    if (others.some((name) => sameText(name, person.name))) await apply(person.id);
    else await modifyProfessional(db, tenant, { id: person.id, active: false });
  }
  for (const name of others)
    if (!team.some((person) => sameText(person.name, name)))
      await registerProfessional(db, tenant, { name, ...schedule });

  await saveBusinessSettings(db, tenant, userId, {
    config: {
      ...(changed ? { hours_mode: 'scheduled', schedule_days: setupHoursToSchedule(hours) } : {}),
      ...(others.length ? {} : { solo_profile_name: owner, solo_identity_mode: 'brand' }),
    },
  });
  const fresh = await reload(db, tenant);
  await presentOffers(db, fresh, fresh.preset_id!, userId);
}

async function saveDelivery(
  db: D1Database,
  tenant: Tenant,
  input: StepInput<'delivery'>,
): Promise<void> {
  const delivers = input.mode !== 'pickup';
  if (delivers && !input.zones.length) throw invalid('Coloque pelo menos um bairro.');
  if (!input.pix && !input.on_delivery) throw invalid('Escolha como o cliente te paga.');
  if (input.pix && !input.pix_key) throw invalid('Escreva a sua chave Pix.');
  const state = await ordersOperations.getAttendanceState(db, tenant.id, tenant.niche_template);
  await ordersOperations.saveAttendanceConfig(
    db,
    tenant.id,
    {
      accepts_delivery: delivers,
      accepts_pickup: input.mode !== 'delivery',
      accepts_pay_on_delivery: input.on_delivery,
    },
    tenant.niche_template,
  );
  await ordersOperations.savePix(db, tenant.id, tenant.niche_template, {
    pix_key: input.pix ? input.pix_key : '',
    pix_recipient_name: input.pix ? state.attendance.pix_recipient_name : '',
  });
  const kept = new Set<string>();
  for (const zone of delivers ? input.zones : []) {
    const before =
      state.zones.find((entry) => entry.id === zone.id) ??
      state.zones.find((entry) => sameText(entry.name, zone.name));
    const saved = await ordersOperations.saveDeliveryZone(
      db,
      tenant.id,
      {
        name: zone.name,
        fee_cents: cents(zone.fee),
        estimated_minutes: input.minutes,
        active: true,
      },
      before?.id,
    );
    kept.add(saved.id);
  }
  for (const zone of state.zones)
    if (!kept.has(zone.id)) await ordersOperations.removeDeliveryZone(db, tenant.id, zone.id);
}

async function saveDeposit(
  db: D1Database,
  tenant: Tenant,
  { percent, pix_key }: { percent: number; pix_key: string },
): Promise<void> {
  if (percent > 0 && !pix_key) throw invalid('Escreva a chave Pix que recebe o sinal.');
  const { attendance } = await quotesOperations.getAttendanceState(db, tenant.id);
  await quotesOperations.savePix(db, tenant.id, {
    pix_key: percent > 0 ? pix_key : attendance.pix_key,
    pix_recipient_name: attendance.pix_recipient_name,
    deposit_percent: percent,
  });
}

async function saveLeadQuestions(
  db: D1Database,
  tenant: Tenant,
  userId: number,
  questions: string[],
): Promise<void> {
  const conflict = () =>
    new AppError(409, undefined, 'As perguntas mudaram em outra tela. Recarregue a página.');
  const previous = await loadConsultiveRuleForProfile(db, tenant.id, DEFAULT_ATTENDANCE_PROFILE_ID);
  const { steps } = validateRuleDefinition({
    ...(previous?.steps ?? { attendance_mode: 'chat' }),
    qualification_questions: questions,
  });
  if (previous) {
    if (JSON.stringify(steps) === JSON.stringify(previous.steps)) return;
    const snapshot = await attendanceSnapshot(db, tenant);
    const rule: ResolvedRule = { ...previous, steps, updated_at: ruleVersion(previous.updated_at) };
    const saved = await updateRuleAndPause(
      db,
      tenant.id,
      previous,
      rule,
      snapshot,
      sameAttendanceSnapshot(8),
      { stepsChanged: true, pauseAccountIds: [] },
    );
    if (!saved) throw conflict();
    return;
  }
  const rule: ResolvedRule = {
    id: crypto.randomUUID(),
    name: 'Primeira conversa',
    steps,
    updated_at: ruleVersion(),
    professional_active: false,
  };
  await createRule(db, tenant.id, rule);
  const profile = await getAttendanceProfile(db, tenant.id, DEFAULT_ATTENDANCE_PROFILE_ID);
  if (!profile) throw conflict();
  await putProfileConsultiveRule(
    db,
    tenant,
    DEFAULT_ATTENDANCE_PROFILE_ID,
    { ruleId: rule.id, allowCatalogActions: false, expectedRevision: profile.revision },
    userId,
  );
}

/** Liga a IA em todos os canais escolhidos, só depois de conferir todos. */
export async function startWorkspaceSetup(
  env: Env,
  tenant: Tenant,
  userId: number,
): Promise<WorkspaceHome> {
  const db = env.DB;
  const { preset_id: presetId, setup } = await setupHome(env, tenant, userId);
  const missing = setupSteps(presetId, tenant.niche_template).find(
    (step) => step.required && !setup!.steps.find((entry) => entry.id === step.id)?.done,
  );
  if (missing) throw new AppError(409, undefined, `Falta responder: ${missing.title}`);
  await presentOffers(db, tenant, presetId, userId);
  const fresh = await reload(db, tenant);
  const access = await loadWorkspaceAccess(db, fresh);
  const accounts = setupChannels(fresh, access).chosen.map((channel) => ({
    channel,
    connection: access.channels[channel].connection!,
  }));
  for (const { connection } of accounts)
    if (connection.bindingRevision === null)
      await putAttendanceBinding(
        db,
        fresh,
        connection.channelAccountId,
        {
          attendanceId: DEFAULT_ATTENDANCE_PROFILE_ID,
          expectedBindingRevision: null,
          expectedConnectionVersion: connection.connectionVersion,
        },
        userId,
      );
  const off = accounts.filter(({ channel }) => !access.channels[channel].enabled);
  // Confere todos antes de ligar o primeiro: nada fica ligado pela metade.
  for (const { channel, connection } of off)
    await reviewAccountActivation(db, fresh, userId, connection.channelAccountId).catch(() => {
      throw new AppError(
        409,
        undefined,
        `Ainda não consigo atender no ${CHANNEL_NAMES[channel]}. Confira em Conexões e tente de novo.`,
      );
    });
  for (const { connection } of off) {
    const { channelAccountId } = connection;
    const review = await reviewAccountActivation(db, fresh, userId, channelAccountId);
    await toggleAccountActivation(db, fresh, userId, {
      channelAccountId,
      expectedConnectionVersion: review.connectionVersion,
      expectedAiVersion: review.aiVersion,
      enabled: true,
      reviewId: review.review.id,
    });
  }
  return loadWorkspaceHome(env, await reload(db, fresh), userId, true);
}
