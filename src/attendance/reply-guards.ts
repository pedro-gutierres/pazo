import { whatsAppContactLink, type RuleBehavior } from '../rules/contract';
import { WAIT_FOR_TEAM } from './text';

const currencies = '(?:R\\$|BRL\\b|USD\\b|\\$|€)';
const writtenAmount =
  '(?:um(?:a)?|dois|duas|tr[eê]s|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|treze|quatorze|catorze|quinze|dezesseis|dezessete|dezoito|dezenove|vinte|trinta|quarenta|cinquenta|sessenta|setenta|oitenta|noventa|cem|cento|duzent[oa]s|trezent[oa]s|quatrocent[oa]s|quinhent[oa]s|seiscent[oa]s|setecent[oa]s|oitocent[oa]s|novecent[oa]s|mil|milh(?:ão|ões)|zero)';
const amount = `(?:\\d|\\b${writtenAmount}\\b)`;
const amountEnd = `(?:\\d[\\d.,]*|\\b${writtenAmount}\\b)`;
const money = new RegExp(
  `${currencies}\\s*[-+]?\\s*${amount}|${amountEnd}\\s*(?:${currencies}|\\b(?:real|reais|centavos?|euros?|d[oó]lar(?:es)?|milh(?:ão|ões) de reais)\\b)`,
  'iu',
);

export function containsPrice(text: string) {
  return money.test(text.normalize('NFKC').replace(/[*_`~\u200B-\u200D\uFEFF]/g, ''));
}

export function approvedFallback(
  fallback: RuleBehavior['unfilled_fallback'],
  phone: string | undefined,
  emergency: string | undefined,
  question: string,
) {
  switch (fallback) {
    case 'contato_suporte':
      return {
        reply: 'Entre em contato com o suporte para esclarecer sua dúvida.',
        link: whatsAppContactLink(phone, question) ?? whatsAppContactLink(emergency, question),
      };
    case 'avaliacao_presencial':
      return { reply: 'A equipe pode esclarecer essa dúvida durante uma avaliação presencial.' };
    case 'contato_secundario':
      return { reply: 'Procure o contato secundário da equipe para esclarecer sua dúvida.' };
    default:
      return { reply: WAIT_FOR_TEAM };
  }
}
