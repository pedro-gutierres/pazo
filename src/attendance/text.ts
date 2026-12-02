import type { ChatTurn } from '../shared/claude';

export const EMPTY_REPLY_MESSAGE = 'Não consegui processar sua mensagem agora. Pode reformular?';
export const WAIT_FOR_TEAM =
  'Vou encaminhar sua mensagem para a equipe, que responde assim que possível.';

export function redactSecrets(value: string): string {
  return value
    .replace(
      /\b(?:sk-ant-[A-Za-z0-9_-]{8,}|pdl_(?:live|sdbx)_apikey_[A-Za-z0-9_-]{8,}|EAA[A-Za-z0-9_-]{30,}|enc:v1:[A-Za-z0-9_+/=:-]{12,}|pbkdf2_v1:[A-Za-z0-9_+/=:-]{12,}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/g,
      '[credencial omitida]',
    )
    .replace(/\bBearer[ \t]+[A-Za-z0-9_.+/=-]{8,}/gi, '[credencial omitida]')
    .replace(
      /\b((?:(?:minha|meu|nova|novo)\s+)?(?:senha|password|token|api[_ -]?key|chave (?:de )?api|c[oó]digo de (?:autentica[cç][aã]o|verifica[cç][aã]o)))[ \t]*(?:[:=]|é[ \t]+)[ \t]*(?:["'][^"'\n]+["']|(?!(?:\[(?:credencial )?omitid[oa]))[^\s,;]+)/gi,
      '$1: [omitido]',
    )
    .replace(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g, '[CPF omitido]');
}

// Identifica formatos comuns e campos explicitamente rotulados. Nomes ou informações
// clínicas em texto livre podem não ser reconhecidos, por isso os recursos do painel
// nunca oferecem cadastros, notas, conversas ou mídias de pacientes ao suporte.
export function redactAssistantText(value: string): string {
  return redactSecrets(value)
    .replace(
      /\b((?:nome d[oa] (?:paciente|contato|cliente)|dados cl[ií]nicos|prontu[aá]rio)\s*[:=])[ \t]*(?!\[omitido\])[^\r\n]+/gi,
      '$1 [omitido]',
    )
    .replace(/\b[A-Z0-9.!#$%&'*+/=?^_\x60{|}~-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[e-mail omitido]')
    .replace(
      /(?:\+?55[ .-]?)?(?:\(\d{2}\)[ .-]?|\b\d{2}[ .-])9?\d{4}[ .-]?\d{4}\b/g,
      '[telefone omitido]',
    )
    .replace(/\b(?:\d[ -]?){9,18}\d\b/g, '[número sensível omitido]');
}

export function cleanAssistantHistory(
  history: ChatTurn[],
  turns = 13,
  characters = 2500,
  startWithUser = true,
): ChatTurn[] {
  const recent = history
    .slice(-turns)
    .map((turn) => ({
      role: turn.role,
      content: redactAssistantText(turn.content.slice(0, characters)).trim(),
    }))
    .filter((turn) => Boolean(turn.content));
  if (!startWithUser) return recent;
  const firstUser = recent.findIndex((turn) => turn.role === 'user');
  return firstUser === -1 ? [] : recent.slice(firstUser);
}

export function withoutActionTags(text: string, limit = 5000): string {
  return text
    .replace(/<<<[\s\S]*?(?:>>>|$)/g, '')
    .trim()
    .slice(0, limit);
}

// Chat apps do not render Markdown: WhatsApp bolds with single asterisks and Instagram has no bold.
export function chatFormatting(text: string, channel: string): string {
  const bold = channel === 'whatsapp' ? '*$1*' : '$1';
  return text
    .replace(/\*\*(?=\S)([^*\n]+?)\*\*/g, bold)
    .replace(/__(?=\S)([^_\n]+?)__/g, bold)
    .replace(/^#{1,6}[ \t]+/gm, '');
}
