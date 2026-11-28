import { tenantConfig } from '../account/access';
import { refreshAgendaAfterProfessionalChange } from '../agenda/readiness';
import { requireSession } from '../account/api-auth';
import type { RequestPortalContext } from '../account/portal-host';
import { catalogPriceAmount, isCatalogCurrency } from '../catalog/price';
import {
  catalogMigrationMessage,
  catalogMigrationPending,
  catalogItems,
  catalogName,
  catalogPending,
  catalogServices,
  productPaymentInstructionsLimit,
  professionalOffers,
  professionalScope,
  servicePaymentInstructionsLimit,
  servicePaymentMethods,
  type CatalogDirectory,
  type CatalogItem,
} from '../catalog/catalog';
import { ruleConfirmation } from '../rules/changes';
import { durationMinutes } from '../shared/dates';
import {
  catalogId,
  expectFields,
  RuleInputError,
  ruleWebUrl,
  inputObject,
  text,
} from '../rules/validation';
import { jsonResponse, readBounded } from '../shared/http';
import { listProfessionals } from '../agenda/repository';
import type { BotConfig, Env, ProcedureItem, ProfessionalRecord, Tenant } from '../shared/types';
import { parseWorkspaceModules } from '../account/workspace-modules';

function parseItem(body: Record<string, unknown>, id: string, before?: ProcedureItem): CatalogItem {
  const { kind, pricing, modality } = body;
  if (kind !== 'service' && kind !== 'physical' && kind !== 'digital')
    throw new RuleInputError('Escolha o tipo do item.');
  expectFields(body, [
    'kind',
    'name',
    'note',
    'price',
    'currency',
    'category',
    'checked',
    'revision',
    ...(kind === 'service'
      ? [
          'duration',
          'pricing',
          'modality',
          'professional_ids',
          'advance_payment',
          'payment_methods',
          'payment_instructions',
        ]
      : [
          'checkout_url',
          'no_checkout_url',
          'payment_instructions',
          'fulfillment',
          'confirm_incomplete',
        ]),
  ]);
  if (body.checked !== undefined && typeof body.checked !== 'boolean')
    throw new RuleInputError('Situação inválida.');
  const item: CatalogItem = {
    id,
    kind,
    checked: (body.checked ?? before?.checked) !== false,
    name: text(body.name, 120, 'o nome'),
    note: text(body.note, 1000, 'a descrição', true),
    category:
      body.category === undefined
        ? before?.category
        : text(body.category, 120, 'a categoria', true),
    price: text(body.price, 300, 'o preço', true),
  };
  if (kind === 'service') {
    const raw = text(body.duration, 40, 'a duração', true);
    const minutes = durationMinutes(raw);
    if (!raw || !/^[0-9]+$/.test(raw) || minutes === null)
      throw new RuleInputError('Informe uma duração de 1 a 720 minutos.');
    if (pricing && pricing !== 'paid' && pricing !== 'free')
      throw new RuleInputError('Escolha uma condição de pagamento válida.');
    if (modality !== 'presencial' && modality !== 'online' && modality !== 'ambos') {
      throw new RuleInputError(
        'Escolha a modalidade do serviço (Presencial, Online ou Presencial e Online).',
      );
    }
    if (body.advance_payment !== undefined && typeof body.advance_payment !== 'boolean')
      throw new RuleInputError('Informe se o pagamento é antecipado.');
    const advancePayment =
      pricing === 'paid' && (body.advance_payment ?? before?.advance_payment) === true;
    const methods =
      body.payment_methods ?? (advancePayment ? before?.payment_methods : undefined) ?? [];
    if (
      !Array.isArray(methods) ||
      methods.length > servicePaymentMethods.length ||
      methods.some((method) => !servicePaymentMethods.some((option) => option === method))
    ) {
      throw new RuleInputError('Selecione formas de pagamento válidas para o serviço.');
    }
    return {
      ...item,
      duration: minutes + ' min',
      pricing: pricing === 'paid' || pricing === 'free' ? pricing : undefined,
      modality,
      ...(advancePayment
        ? {
            advance_payment: true,
            payment_methods: [...new Set<string>(methods)],
            payment_instructions: text(
              body.payment_instructions === undefined
                ? before?.payment_instructions
                : body.payment_instructions,
              servicePaymentInstructionsLimit,
              'os detalhes do pagamento antecipado',
              true,
            ),
          }
        : {}),
      ...(pricing === 'free'
        ? { price: undefined }
        : validatedPrice(item.price, body.currency, before, pricing === 'paid')),
    };
  }
  if (body.no_checkout_url !== undefined && typeof body.no_checkout_url !== 'boolean')
    throw new RuleInputError('Opção de link de pagamento inválida.');
  const noCheckoutUrl = body.no_checkout_url === true;
  const url = noCheckoutUrl ? undefined : text(body.checkout_url, 2048, 'o link', true);
  const checkout_url = ruleWebUrl(url);
  if (url && !checkout_url) throw new RuleInputError('Informe um link HTTP ou HTTPS válido.');
  return {
    ...item,
    ...validatedPrice(item.price, body.currency, before),
    checkout_url,
    ...(noCheckoutUrl
      ? {
          no_checkout_url: true,
          payment_instructions: text(
            body.payment_instructions,
            productPaymentInstructionsLimit,
            'as instruções de pagamento',
            true,
          ),
        }
      : {}),
    fulfillment: text(body.fulfillment, 1000, 'as informações de entrega ou acesso', true),
  };
}

function validatedPrice(
  value: string | undefined,
  selectedCurrency: unknown,
  before?: ProcedureItem,
  required = false,
) {
  const currency = selectedCurrency === undefined ? (before?.currency ?? 'BRL') : selectedCurrency;
  if (!isCatalogCurrency(currency))
    throw new RuleInputError('Selecione BRL, USD ou EUR para a moeda.');
  const price = catalogPriceAmount(value);
  if ((required || value) && !price)
    throw new RuleInputError('Informe o preço com números e até duas casas decimais.');
  return { price, currency };
}

const referenced = `SELECT r.name FROM rules r WHERE r.tenant_id=?1 AND (
  EXISTS (SELECT 1 FROM json_each(r.steps_json,'$.service_ids') WHERE value=?2)
  OR json_extract(r.steps_json,'$.service_id')=?2
  OR EXISTS (SELECT 1 FROM json_each(r.steps_json,'$.products') WHERE json_extract(value,'$.id')=?2))`;

function directory(
  items: ProcedureItem[],
  all: ProfessionalRecord[],
  agenda: boolean,
  teamStructure: 'solo' | 'team' = 'team',
  serviceMode?: BotConfig['service_mode'],
): CatalogDirectory {
  const professionals = all.filter((item) => item.active === 1);
  const services = catalogServices({ clinic_name: '', procedure_items: items });
  const scopes = professionals.map((item) => ({
    id: item.id,
    scope: professionalScope(item, services),
  }));
  return {
    agenda,
    team_structure: teamStructure,
    ...(serviceMode ? { service_mode: serviceMode } : {}),
    professionals: professionals.map(({ id, name }, index) => ({
      id,
      name,
      all_services: scopes[index].scope.mode === 'all',
    })),
    items: items.flatMap((item) => {
      if (!item?.id) return [];
      const service = !item.kind || item.kind === 'service';
      const professional_ids = service
        ? scopes.filter((pro) => professionalOffers(pro.scope, item.id!)).map((pro) => pro.id)
        : [];
      const pending = catalogPending(item);
      if (service && !agenda) pending.push('Agenda');
      if (service && !professional_ids.length)
        pending.push(teamStructure === 'solo' ? 'Configurações do Negócio' : 'Profissionais');
      return [
        {
          ...item,
          id: item.id,
          eligible: item.checked !== false && !pending.length,
          pending,
          professional_ids,
        },
      ];
    }),
  };
}

const catalogRevision = (items: ProcedureItem[], professionals: ProfessionalRecord[]) =>
  ruleConfirmation([
    items,
    professionals.map((p) => [p.id, p.active, p.procedures_json, p.catalog_scope_json]),
  ]);

function removeProfessionalService(
  pro: ProfessionalRecord,
  service: CatalogItem,
  services: CatalogItem[],
): ProfessionalRecord {
  const scope = professionalScope(pro, services);
  const scopeIds = scope.ids.filter((id) => id !== service.id);
  let legacy = pro.procedures_json;
  try {
    const names: unknown = JSON.parse(legacy);
    if (Array.isArray(names)) {
      const remaining = names.filter(
        (name) => typeof name !== 'string' || catalogName(name) !== catalogName(service.name),
      );
      if (remaining.length !== names.length) legacy = JSON.stringify(remaining);
    }
  } catch {}
  if (scopeIds.length === scope.ids.length && legacy === pro.procedures_json) return pro;
  return {
    ...pro,
    procedures_json: legacy,
    catalog_scope_json: JSON.stringify({ ...scope, ids: scopeIds }),
  };
}

async function writeCatalog(
  db: Env['DB'],
  tenant: Tenant,
  itemId: string,
  items: ProcedureItem[],
  professionals: ProfessionalRecord[],
  nextProfessionals: ProfessionalRecord[],
  rejectReferenced: boolean,
) {
  const nextConfig = {
    ...tenantConfig(tenant),
    catalog_revision: crypto.randomUUID(),
    procedure_items: items,
  };
  const serialized = JSON.stringify(nextConfig);
  const update = db
    .prepare(`UPDATE tenants SET bot_config=?3 WHERE id=?1 AND bot_config IS ?4
    AND (?5=0 OR NOT EXISTS (${referenced}))
    AND (SELECT count(*) FROM professionals WHERE tenant_id=?1)=json_array_length(?6)
    AND NOT EXISTS (SELECT 1 FROM json_each(?6) input WHERE NOT EXISTS
      (SELECT 1 FROM professionals p WHERE p.tenant_id=?1 AND p.id=json_extract(input.value,'$.id')
       AND p.active IS json_extract(input.value,'$.active') AND p.procedures_json IS json_extract(input.value,'$.legacy')
       AND p.catalog_scope_json IS json_extract(input.value,'$.scope')))`)
    .bind(
      tenant.id,
      itemId,
      serialized,
      tenant.bot_config,
      Number(rejectReferenced),
      JSON.stringify(
        professionals.map((p) => ({
          id: p.id,
          active: p.active,
          legacy: p.procedures_json,
          scope: p.catalog_scope_json ?? null,
        })),
      ),
    );
  let refreshAgenda = false;
  const statements = [
    update,
    ...nextProfessionals.flatMap((pro, index) => {
      const previous = professionals[index];
      if (pro === previous) return [];
      const legacyChanged = pro.procedures_json !== previous.procedures_json;
      refreshAgenda ||= legacyChanged;
      return [
        db
          .prepare(`UPDATE professionals SET catalog_scope_json=?1${legacyChanged ? ', procedures_json=?5' : ''}
      WHERE tenant_id=?2 AND id=?3 AND EXISTS (SELECT 1 FROM tenants WHERE id=?2 AND bot_config IS ?4)`)
          .bind(
            pro.catalog_scope_json ?? null,
            tenant.id,
            pro.id,
            serialized,
            ...(legacyChanged ? [pro.procedures_json] : []),
          ),
      ];
    }),
  ];
  if (refreshAgenda) statements.push(refreshAgendaAfterProfessionalChange(db, tenant.id));
  const [saved] = await db.batch(statements);
  return Boolean(saved.meta.changes);
}

export async function handleCatalogRoutes(
  request: Request,
  env: Env,
  url: URL,
  portal?: RequestPortalContext,
) {
  const match = url.pathname.match(/^\/api\/catalog(?:\/([A-Za-z0-9_-]{1,80}))?$/);
  if (!match) return null;
  const auth = await requireSession(request, env, portal);
  if ('response' in auth) return auth.response;
  if (!auth.canManageWorkspace)
    return jsonResponse({ error: 'Acesso exclusivo à administração do negócio.' }, 403);
  const { tenant } = auth;
  const config = tenantConfig(tenant);
  const teamStructure =
    config.team_structure === 'solo' || config.team_structure === 'team'
      ? config.team_structure
      : undefined;
  const db = env.DB;
  const original = catalogItems(config);
  const items = original.map((item) => (item.id ? item : { ...item, id: crypto.randomUUID() }));
  const agenda = parseWorkspaceModules(tenant).agenda;
  const professionals = await listProfessionals(db, tenant.id);
  if (!match[1] && request.method === 'GET') {
    // Imports through the legacy business API can still contain items without IDs.
    if (items.some((item, index) => item !== original[index])) {
      const updated = await db
        .prepare('UPDATE tenants SET bot_config=?1 WHERE id=?2 AND bot_config IS ?3')
        .bind(
          JSON.stringify({
            ...config,
            procedure_items: items,
            catalog_revision: crypto.randomUUID(),
          }),
          tenant.id,
          tenant.bot_config,
        )
        .run();
      if (!updated.meta.changes)
        return jsonResponse({ error: 'O catálogo mudou. Atualize a página.' }, 409);
    }
    return jsonResponse({
      ...directory(items, professionals, agenda, teamStructure, config.service_mode),
      revision: await catalogRevision(items, professionals),
    });
  }
  if (
    request.method !== (match[1] ? 'PATCH' : 'POST') &&
    !(match[1] && request.method === 'DELETE')
  ) {
    return jsonResponse({ error: 'Método não permitido.' }, 405);
  }

  try {
    const body = inputObject(
      JSON.parse(new TextDecoder().decode(await readBounded(request.body, 32_000))),
      'Item do catálogo',
    );
    const id = match[1] ? catalogId(match[1]) : crypto.randomUUID();
    const before = items.find((item) => item.id === id);
    if (match[1] && !before) return jsonResponse({ error: 'Item não encontrado.' }, 404);
    if (body.revision !== (await catalogRevision(original, professionals)))
      throw new RuleInputError('O catálogo mudou. Atualize a página antes de salvar.', 409);
    if (request.method === 'DELETE' && before) {
      expectFields(body, ['revision']);
      const service = !before.kind || before.kind === 'service';
      const label = service ? 'serviço' : 'produto';
      const { results } = await db.prepare(referenced).bind(tenant.id, id).all<{ name: string }>();
      if (results.length)
        throw new RuleInputError(
          `Retire o ${label} destas regras antes de excluir: ` +
            results.map((row) => row.name).join(', ') +
            '.',
          409,
        );
      const remaining = items.filter((item) => item.id !== id);
      const services = catalogServices({ ...config, procedure_items: items });
      const nextProfessionals = service
        ? professionals.map((pro) => removeProfessionalService(pro, { ...before, id }, services))
        : professionals;
      if (
        !(await writeCatalog(db, tenant, id, remaining, professionals, nextProfessionals, true))
      ) {
        throw new RuleInputError(
          'O catálogo, as regras ou a equipe mudaram. Atualize a página antes de excluir.',
          409,
        );
      }
      return jsonResponse({
        ...directory(remaining, nextProfessionals, agenda, teamStructure, config.service_mode),
        revision: await catalogRevision(remaining, nextProfessionals),
      });
    }
    const item = parseItem(body, id, before);
    const service = item.kind === 'service';
    const wasService = before && (!before.kind || before.kind === 'service');
    const oldServices = catalogServices({ ...config, procedure_items: items });
    if (before && wasService !== service)
      throw new RuleInputError('O tipo serviço ou produto é definido no cadastro.');
    if (
      items.some(
        (other) =>
          other.id !== id &&
          (!other.kind || other.kind === 'service') === service &&
          catalogName(other.name) === catalogName(item.name) &&
          (!before || catalogName(before.name) !== catalogName(item.name)),
      )
    ) {
      throw new RuleInputError('Já existe um item com este nome.');
    }

    const activeIds = new Set(professionals.filter((pro) => pro.active === 1).map((pro) => pro.id));
    const selected = teamStructure === 'solo' && service ? [...activeIds] : body.professional_ids;
    if (
      selected !== undefined &&
      (!Array.isArray(selected) || selected.some((value) => !activeIds.has(value)))
    ) {
      throw new RuleInputError('Selecione apenas profissionais ativos deste negócio.');
    }
    const scopeUpdates = professionals.flatMap((pro) => {
      if (!service) return [];
      const scope = professionalScope(pro, oldServices);
      const included = professionalOffers(scope, id);
      const desired =
        Array.isArray(selected) && pro.active === 1 ? selected.includes(pro.id) : included;
      if (desired === included && (pro.catalog_scope_json || !before || before.name === item.name))
        return [];
      const ids = scope.ids.filter((value) => value !== id);
      if (scope.mode === 'all' ? !desired : desired) ids.push(id);
      return [{ pro, scope: JSON.stringify({ mode: scope.mode, ids }) }];
    });
    const nextItems = before
      ? items.map((other) => (other.id === id ? item : other))
      : [...items, item];
    const nextProfessionals = professionals.map((pro) => {
      const change = scopeUpdates.find((update) => update.pro.id === pro.id);
      return change ? { ...pro, catalog_scope_json: change.scope } : pro;
    });
    const nextDirectory = directory(
      nextItems,
      nextProfessionals,
      agenda,
      teamStructure,
      config.service_mode,
    );
    const currentItem = nextDirectory.items.find((entry) => entry.id === id)!;
    if (!service && currentItem.pending.length && body.confirm_incomplete !== true) {
      throw new RuleInputError(
        'Confirme o salvamento do produto com informações incompletas.',
        409,
      );
    }
    const invalidates = Boolean(before && !currentItem.eligible);
    if (invalidates) {
      const { results } = await db.prepare(referenced).bind(tenant.id, id).all<{ name: string }>();
      if (results.length)
        throw new RuleInputError(
          'Substitua ou retire o item destas regras antes de salvar: ' +
            results.map((row) => row.name).join(', ') +
            '.',
          409,
        );
    }
    if (
      !(await writeCatalog(
        db,
        tenant,
        id,
        nextItems,
        professionals,
        nextProfessionals,
        invalidates,
      ))
    ) {
      throw new RuleInputError(
        'O catálogo ou a equipe mudou. Atualize a página antes de salvar.',
        409,
      );
    }
    return jsonResponse(
      {
        ...nextDirectory,
        item: currentItem,
        revision: await catalogRevision(nextItems, nextProfessionals),
      },
      before ? 200 : 201,
    );
  } catch (error) {
    if (error instanceof SyntaxError)
      return jsonResponse({ error: 'Item do catálogo inválido.' }, 400);
    if (error instanceof RuleInputError)
      return jsonResponse({ error: error.message }, error.status);
    if (catalogMigrationPending(error))
      return jsonResponse(
        { error: catalogMigrationMessage, code: 'CATALOG_MIGRATION_PENDING' },
        503,
      );
    throw error;
  }
}
