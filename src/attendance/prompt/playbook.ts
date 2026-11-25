import { catalogItems } from '../../catalog/catalog';
import type { FunnelDefinition } from '../../funnels/contract';
import type { BotConfig } from '../../shared/types';

export function buildPlaybookSection(cfg: BotConfig, funnel?: FunnelDefinition | null): string[] {
  if (!funnel) return [];
  const items = catalogItems(cfg);
  const targetName = (id?: string) => id ? (items.find(item => item.id === id)?.name || id) : '';
  const lines: string[] = [];

  if (funnel.objective_type === 'qualify_handoff' && funnel.steps.qualification_questions.length > 0) {
    lines.push('', 'PERGUNTAS DE QUALIFICAÇÃO');
    for (const question of funnel.steps.qualification_questions) {
      lines.push(`- ${question}`);
    }
  }

  const objections = 'objections' in funnel.steps ? funnel.steps.objections : undefined;
  if (objections && objections.length > 0) {
    lines.push('', 'OBJEÇÕES');
    for (const { trigger, response, target_id } of objections) {
      lines.push(`- ${target_id ? `Sobre: ${targetName(target_id)} | ` : ''}Objeção: ${trigger} | Resposta: ${response}`);
    }
  }

  const faq = funnel.steps.faq_items;
  if (faq && faq.length > 0) {
    lines.push('', 'BASE DE CONHECIMENTO');
    for (const { question, answer, target_id } of faq) {
      lines.push(`- ${target_id ? `Sobre: ${targetName(target_id)} | ` : ''}Pergunta: ${question} | Resposta: ${answer}`);
    }
  }

  return lines;
}
