import { catalogItems } from '../../catalog';
import type { RuleDefinition } from '../../rules';
import type { CatalogItem } from '../../shared/types';

export function buildPlaybookSection(
  catalog: readonly CatalogItem[],
  rule?: RuleDefinition | null,
): string[] {
  if (!rule) return [];
  const items = catalogItems(catalog);
  const targetName = (id?: string) => (id ? items.find((item) => item.id === id)?.name || id : '');
  const lines: string[] = [];

  if (rule.objective_type === 'qualify_handoff' && rule.steps.qualification_questions.length > 0) {
    lines.push('', 'PERGUNTAS DE QUALIFICAÇÃO');
    for (const question of rule.steps.qualification_questions) {
      lines.push(`- ${question}`);
    }
  }

  const objections = 'objections' in rule.steps ? rule.steps.objections : undefined;
  if (objections && objections.length > 0) {
    lines.push('', 'OBJEÇÕES');
    for (const { trigger, response, target_id } of objections) {
      lines.push(
        `- ${target_id ? `Sobre: ${targetName(target_id)} | ` : ''}Objeção: ${trigger} | Resposta: ${response}`,
      );
    }
  }

  const faq = rule.steps.faq_items;
  if (faq && faq.length > 0) {
    lines.push(
      '',
      'BASE DE CONHECIMENTO',
      '- Respostas definidas pelo negócio. Quando o contato perguntar algo que corresponde a uma pergunta abaixo, mesmo com outras palavras, responda com a resposta cadastrada: adapte o tom, não mude o sentido. Ela vale mesmo que o catálogo ou outros dados estejam incompletos, e vem antes de qualquer encaminhamento.',
    );
    for (const { question, answer, target_id } of faq) {
      lines.push(
        `- ${target_id ? `Sobre: ${targetName(target_id)} | ` : ''}Pergunta: ${question} | Resposta: ${answer}`,
      );
    }
  }

  return lines;
}
