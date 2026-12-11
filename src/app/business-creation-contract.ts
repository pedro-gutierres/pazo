import * as v from 'valibot';
import { READY_NICHE_IDS } from '../shared/niche-pack-contract';

// Contrato da criação do negócio pelo ramo: o dono escolhe um ramo pronto e responde as
// perguntas fixas dele. Roda no painel e no Worker: não importe nada que dependa do Worker.

const scheduleDay = v.object({
  day: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(6)),
  enabled: v.boolean(),
  startHour: v.pipe(v.string(), v.maxLength(2)),
  startMinute: v.pipe(v.string(), v.maxLength(2)),
  endHour: v.pipe(v.string(), v.maxLength(2)),
  endMinute: v.pipe(v.string(), v.maxLength(2)),
});

/** Corpo de POST /api/workspaces e de POST /api/workspace/rebuild. */
export const creationBody = v.object({
  niche: v.picklist(READY_NICHE_IDS, 'Escolha um dos tipos de negócio da lista.'),
  name: v.pipe(
    v.string(),
    v.trim(),
    v.minLength(1, 'Conte como se chama o seu negócio.'),
    v.maxLength(120),
  ),
  answers: v.pipe(
    v.record(
      v.pipe(v.string(), v.maxLength(60)),
      v.union([v.pipe(v.string(), v.maxLength(600)), v.boolean()]),
    ),
    v.check((answers) => Object.keys(answers).length <= 40),
  ),
  address: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(300))),
  schedule_days: v.optional(v.pipe(v.array(scheduleDay), v.maxLength(7))),
  team_structure: v.picklist(['solo', 'team']),
});
export type CreationBody = v.InferOutput<typeof creationBody>;
