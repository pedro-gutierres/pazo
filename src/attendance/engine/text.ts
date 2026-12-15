export {
  chatFormatting,
  cleanAssistantHistory,
  redactAssistantText,
  redactSecrets,
  withoutActionTags,
} from '../../shared/text-sanitize';

export const EMPTY_REPLY_MESSAGE = 'Não consegui processar sua mensagem agora. Pode reformular?';
export const WAIT_FOR_TEAM =
  'Vou encaminhar sua mensagem para a equipe, que responde assim que possível.';
