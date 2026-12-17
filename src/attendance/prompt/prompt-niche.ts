import { nicheFacts, type NicheAnswers, type NichePack } from '../../shared/niche-pack-contract';
import { resolveNichePack } from '../../shared/niche-packs';
import type { PresetId } from '../../shared/business-presets';

/** Pacote do nicho do negócio; o mesmo para produção e simulador. */
export function tenantNichePack(tenant: {
  preset_id?: string | null;
  niche_template?: string | null;
}): NichePack | undefined {
  if (!tenant.preset_id) return undefined;
  return resolveNichePack(tenant.preset_id as PresetId, tenant.niche_template ?? null);
}

/** Fatos das respostas do nicho, o jeito de atender e os casos graves que pedem a equipe. */
export function buildNicheSection(pack: NichePack | undefined, answers: NicheAnswers): string[] {
  if (!pack) return [];
  const facts = nicheFacts(pack, answers);
  if (!facts.length && !pack.aiInstructions.length && !pack.graveCases.length) return [];
  const lines = ['', 'JEITO DESTE NEGÓCIO'];
  lines.push(...pack.aiInstructions.map((line) => `- ${line}`));
  if (facts.length) lines.push('Informado pelo negócio:', ...facts.map((fact) => `- ${fact}`));
  if (pack.graveCases.length) {
    lines.push(
      `- Nestes casos, avise que alguém da equipe vai falar com a pessoa e chame transferir_para_equipe com grave=true: ${pack.graveCases.join('; ')}.`,
    );
  }
  return lines;
}
