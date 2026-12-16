import * as v from 'valibot';
import { defineRoute, responseOf } from '../../shared/api-contract';
import type { SupportedChannel } from '../../shared/types';
import { ruleTones, ruleBehaviorTextLimits, type RuleBehavior } from '../../rules/contract';

export const DEFAULT_ATTENDANCE_PROFILE_ID = 'default';

const trimmedId = (label: string) =>
  v.pipe(
    v.string(`${label} inválido.`),
    v.transform((value) => value.trim()),
    v.minLength(1, `${label} obrigatório.`),
    v.maxLength(80, `${label} muito longo.`),
    v.regex(/^[a-zA-Z0-9_-]+$/, `${label} inválido.`),
  );

const positiveInt = (label: string) =>
  v.pipe(
    v.number(`${label} inválido.`),
    v.integer(`${label} inválido.`),
    v.minValue(1, `${label} inválido.`),
  );

const nonNegInt = (label: string) =>
  v.pipe(
    v.number(`${label} inválido.`),
    v.integer(`${label} inválido.`),
    v.minValue(0, `${label} inválido.`),
  );

const profileNameSchema = v.pipe(
  v.string('Informe o nome do atendimento.'),
  v.transform((value) => value.trim()),
  v.minLength(1, 'Informe o nome do atendimento.'),
  v.maxLength(80, 'Use até 80 caracteres no nome do atendimento.'),
);

export const behaviorOverridesPatchSchema = v.strictObject({
  tone: v.optional(v.nullable(v.picklist(ruleTones, 'Tom inválido.'))),
  emoji_style: v.optional(
    v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(ruleBehaviorTextLimits.emoji_style))),
  ),
  response_delay_seconds: v.optional(
    v.nullable(
      v.pipe(
        v.number('Tempo de espera inválido.'),
        v.integer('Tempo de espera inválido.'),
        v.minValue(0, 'O tempo de espera vai de 0 a 90 segundos.'),
        v.maxValue(90, 'O tempo de espera vai de 0 a 90 segundos.'),
      ),
    ),
  ),
  custom_instructions: v.optional(
    v.nullable(
      v.pipe(
        v.string('Instruções inválidas.'),
        v.transform((value) => value.trim()),
        v.maxLength(
          ruleBehaviorTextLimits.custom_instructions,
          'Use até 700 caracteres nas instruções.',
        ),
      ),
    ),
  ),
  voice_replies: v.optional(v.nullable(v.boolean('Opção de voz inválida.'))),
  split_messages: v.optional(v.nullable(v.boolean('Opção de divisão inválida.'))),
});

export type BehaviorOverridesPatch = v.InferOutput<typeof behaviorOverridesPatchSchema>;

export const createAttendanceProfileBody = v.strictObject({
  name: profileNameSchema,
  requestId: v.pipe(
    v.string('Identificador de pedido obrigatório.'),
    v.transform((value) => value.trim()),
    v.minLength(8, 'Identificador de pedido inválido.'),
    v.maxLength(120, 'Identificador de pedido inválido.'),
  ),
  copyFromId: v.optional(trimmedId('Atendimento de origem')),
});

export type CreateAttendanceProfileInput = v.InferOutput<typeof createAttendanceProfileBody>;

export const patchAttendanceProfileBody = v.pipe(
  v.strictObject({
    expectedRevision: positiveInt('Revisão'),
    name: v.optional(profileNameSchema),
    overrides: v.optional(behaviorOverridesPatchSchema),
    archive: v.optional(v.boolean('Valor de arquivamento inválido.')),
    impactId: v.optional(
      v.pipe(
        v.string('Identificador de impacto inválido.'),
        v.transform((value) => value.trim()),
        v.minLength(1),
        v.maxLength(128),
      ),
    ),
  }),
  v.check(
    (data) => !(data.archive === true && (data.name !== undefined || data.overrides !== undefined)),
    'Arquivar o atendimento deve ser feito separadamente de outras alterações.',
  ),
  v.check(
    (data) => data.archive === true || data.name !== undefined || data.overrides !== undefined,
    'Informe o que deseja alterar no atendimento.',
  ),
);

export type PatchAttendanceProfileInput = v.InferOutput<typeof patchAttendanceProfileBody>;

export const putAttendanceBindingBody = v.strictObject({
  attendanceId: trimmedId('Atendimento'),
  expectedBindingRevision: v.nullable(positiveInt('Revisão do vínculo')),
  expectedConnectionVersion: nonNegInt('Versão da conexão'),
  impactId: v.optional(
    v.pipe(
      v.string('Identificador de impacto inválido.'),
      v.transform((value) => value.trim()),
      v.minLength(1),
      v.maxLength(128),
    ),
  ),
});

export type PutAttendanceBindingInput = v.InferOutput<typeof putAttendanceBindingBody>;

export const putProfileRuleBody = v.strictObject({
  ruleId: v.nullable(trimmedId('Regra')),
  allowCatalogActions: v.optional(v.boolean('Permissão de catálogo inválida.')),
  expectedRevision: positiveInt('Revisão'),
  impactId: v.optional(
    v.pipe(
      v.string('Identificador de impacto inválido.'),
      v.transform((value) => value.trim()),
      v.minLength(1),
      v.maxLength(128),
    ),
  ),
});

export type PutProfileRuleInput = v.InferOutput<typeof putProfileRuleBody>;

const pauseTargetSchema = v.strictObject({
  channelAccountId: positiveInt('Conexão'),
  expectedConnectionVersion: nonNegInt('Versão da conexão'),
  expectedAiVersion: nonNegInt('Versão da IA'),
});

export const pauseAllAttendanceBody = v.pipe(
  v.strictObject({
    targets: v.pipe(
      v.array(pauseTargetSchema, 'Informe as conexões a pausar.'),
      v.minLength(1, 'Informe pelo menos uma conexão.'),
      v.maxLength(100, 'Limite de conexões excedido.'),
    ),
    impactId: v.pipe(
      v.string('Prévia de impacto obrigatória.'),
      v.transform((value) => value.trim()),
      v.minLength(1, 'Prévia de impacto obrigatória.'),
      v.maxLength(128),
    ),
  }),
  v.check(
    (data) =>
      new Set(data.targets.map((item) => item.channelAccountId)).size === data.targets.length,
    'Lista de conexões contém duplicatas.',
  ),
);

export type PauseAllAttendanceInput = v.InferOutput<typeof pauseAllAttendanceBody>;

export const attendanceImpactBody = v.variant('action', [
  v.strictObject({
    action: v.literal('profile_patch'),
    attendanceId: trimmedId('Atendimento'),
    expectedRevision: positiveInt('Revisão'),
    name: v.optional(profileNameSchema),
    overrides: v.optional(behaviorOverridesPatchSchema),
    archive: v.optional(v.boolean()),
  }),
  v.strictObject({
    action: v.literal('binding_put'),
    channelAccountId: positiveInt('Conexão'),
    attendanceId: trimmedId('Atendimento'),
    expectedBindingRevision: v.nullable(positiveInt('Revisão do vínculo')),
    expectedConnectionVersion: nonNegInt('Versão da conexão'),
  }),
  v.strictObject({
    action: v.literal('selection_put'),
    attendanceId: trimmedId('Atendimento'),
    expectedRevision: v.nullable(v.string()),
    selection: v.record(v.string(), v.unknown()),
  }),
  v.strictObject({
    action: v.literal('profile_rule_put'),
    attendanceId: trimmedId('Atendimento'),
    expectedRevision: positiveInt('Revisão'),
    ruleId: v.nullable(trimmedId('Regra')),
    allowCatalogActions: v.optional(v.boolean()),
  }),
  v.strictObject({
    action: v.literal('catalog_item_patch'),
    itemId: v.pipe(
      v.string(),
      v.transform((s) => s.trim()),
      v.minLength(1),
      v.maxLength(80),
    ),
    changes: v.record(v.string(), v.unknown()),
  }),
  v.strictObject({
    action: v.literal('pause_all'),
    targets: v.pipe(
      v.array(pauseTargetSchema),
      v.minLength(1, 'Informe pelo menos uma conexão.'),
      v.maxLength(100),
    ),
  }),
]);

export type AttendanceImpactInput = v.InferOutput<typeof attendanceImpactBody>;

export function parseBehaviorOverrides(json: string | null | undefined): Partial<RuleBehavior> {
  if (!json) return {};
  try {
    const parsed = v.safeParse(behaviorOverridesPatchSchema, JSON.parse(json));
    return parsed.success ? mergeBehaviorOverrides({}, parsed.output) : {};
  } catch {
    return {};
  }
}

export function mergeBehaviorOverrides(
  current: Partial<RuleBehavior>,
  patch: BehaviorOverridesPatch,
): Partial<RuleBehavior> {
  const next: Record<string, unknown> = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (value === null || (key === 'custom_instructions' && value === '')) {
      delete next[key];
    } else {
      next[key] = value;
    }
  }
  return next as Partial<RuleBehavior>;
}

/** Um atendimento com o que ele oferece e as conexões que o usam. */
export interface AttendanceProfileSummary {
  id: string;
  name: string;
  isDefault: boolean;
  revision: number;
  overrides: Partial<RuleBehavior>;
  validOfferIds: string[];
  allowCatalogActions: boolean;
  ruleId: string | null;
  ready: boolean;
  boundAccounts: Array<{
    channelAccountId: number;
    channel: SupportedChannel;
    label: string;
    aiEnabled: boolean;
    status: string;
    connectionVersion: number;
    aiVersion: number;
    bindingRevision: number | null;
  }>;
  reach: {
    connectedCount: number;
    enabledCount: number;
  };
}

/** O que uma alteração faz em cada conexão. */
export interface AffectedAccountImpact {
  channelAccountId: number;
  channel: SupportedChannel;
  label: string;
  currentAiEnabled: boolean;
  willPause: boolean;
  consequence: 'pause' | 'stays_paused' | 'invalidate_review' | 'none';
  connectionVersion: number;
  aiVersion: number;
  bindingRevision: number | null;
}

export interface AttendanceImpactPreview {
  impactId: string;
  action: AttendanceImpactInput['action'];
  requiresPause: boolean;
  affectedAccounts: AffectedAccountImpact[];
}

/**
 * Recusa 409 `IMPACT_REVIEW_REQUIRED`: a alteração pausa a IA de alguma conexão e precisa voltar
 * com o `impactId` desta prévia.
 */
export interface ImpactReviewRequired {
  error: string;
  code: 'IMPACT_REVIEW_REQUIRED';
  impact: AttendanceImpactPreview;
}

const profileBodyLimit = 64 * 1024;

export const attendanceProfileRoutes = {
  list: defineRoute({
    method: 'GET',
    path: '/api/attendance/profiles',
    response: responseOf<{ profiles: AttendanceProfileSummary[] }>(),
  }),
  create: defineRoute({
    method: 'POST',
    path: '/api/attendance/profiles',
    body: createAttendanceProfileBody,
    bodyLimit: profileBodyLimit,
    response: responseOf<{ profile: AttendanceProfileSummary }>(),
  }),
  update: defineRoute({
    method: 'PATCH',
    path: '/api/attendance/profiles/:id',
    body: patchAttendanceProfileBody,
    bodyLimit: profileBodyLimit,
    response: responseOf<{ profile: AttendanceProfileSummary | null; archived: boolean }>(),
  }),
  saveRule: defineRoute({
    method: 'PUT',
    path: '/api/attendance/profiles/:id/rule',
    body: putProfileRuleBody,
    bodyLimit: profileBodyLimit,
    response: responseOf<{
      profile: AttendanceProfileSummary | null;
      pausedAccountIds: number[];
    }>(),
  }),
  saveBinding: defineRoute({
    method: 'PUT',
    path: '/api/attendance/bindings/:channelAccountId',
    body: putAttendanceBindingBody,
    bodyLimit: profileBodyLimit,
    response: responseOf<{
      binding: {
        channelAccountId: number;
        attendanceId: string | null;
        revision: number | null;
        aiEnabled: boolean;
        aiVersion: number;
      } | null;
      pausedAccountIds: number[];
    }>(),
  }),
  previewImpact: defineRoute({
    method: 'POST',
    path: '/api/attendance/impact',
    body: attendanceImpactBody,
    bodyLimit: profileBodyLimit,
    response: responseOf<AttendanceImpactPreview>(),
  }),
  pauseAll: defineRoute({
    method: 'POST',
    path: '/api/attendance/pause-all',
    body: pauseAllAttendanceBody,
    bodyLimit: profileBodyLimit,
    response: responseOf<{ success: true; pausedAccountIds: number[] }>(),
  }),
};
