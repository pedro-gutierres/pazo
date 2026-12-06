import { catalogItems } from '../../catalog';
import { qualificationSteps, type AttendanceDefinition } from '../../rules';
import type { CatalogItem } from '../../shared/types';
import { redactSecrets, withoutActionTags } from '../text';
import type { AttendanceSettings } from '../attendance-settings-contract';

export function buildPlaybookSection(
  catalog: readonly CatalogItem[],
  rule?: AttendanceDefinition | null,
  settings?: AttendanceSettings,
): string[] {
  const items = catalogItems(catalog);
  const targetName = (id?: string) => (id ? items.find((item) => item.id === id)?.name || id : '');
  const lines: string[] = [];

  const questions = qualificationSteps(rule)?.qualification_questions ?? [];
  if (questions.length) {
    lines.push('', 'PERGUNTAS DE QUALIFICAÇÃO');
    for (const question of questions) {
      lines.push(`- ${question}`);
    }
  }

  const objections = [
    ...(rule && 'objections' in rule.steps ? (rule.steps.objections ?? []) : []),
    ...(settings?.objections ?? []),
  ];
  if (objections && objections.length > 0) {
    lines.push('', 'OBJEÇÕES');
    for (const { trigger, response, target_id } of objections) {
      lines.push(
        `- ${target_id ? `Sobre: ${targetName(target_id)} | ` : ''}Objeção: ${trigger} | Resposta: ${response}`,
      );
    }
  }

  const faq = [...(rule?.steps.faq_items ?? []), ...(settings?.faq_items ?? [])];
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

  if (settings?.escalation) {
    lines.push(
      '',
      'ENCAMINHAMENTO DE SUPORTE',
      `- Se a base de conhecimento não resolver um caso de suporte, use transferir_para_equipe com support=true conforme este critério: ${withoutActionTags(redactSecrets(settings.escalation))}`,
    );
  }

  return lines;
}
