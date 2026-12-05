import type { AttendanceObjective } from '../../rules/contract';
import { ruleBehaviorTextLimits as limits } from '../../rules/contract';
import { FormSection, InputField, SelectField, TextAreaField } from '../components';

export type BehaviorPanelState = {
  objective?: AttendanceObjective;
  /** Agendamento cujos serviços escolhidos são todos gratuitos: não há preço para comentar. */
  onlyFreeServices: boolean;
  fallback: 'aguardar_especialista' | 'contato_suporte';
  teamStructure?: 'solo' | 'team' | null;
};

export type BehaviorPanelActions = {
  onFallback: (fallback: BehaviorPanelState['fallback']) => void;
};

const delayHelp =
  'Quanto tempo a IA espera antes de responder. A contagem recomeça a cada nova mensagem, para juntar o que o cliente manda em sequência.\n\nUse 0 para responder na hora ou deixe em branco para o Pazo ajustar a espera sozinho, até 90 segundos.';
const voiceHelp =
  'No WhatsApp, quando a primeira mensagem respondida da conversa é um áudio, a IA também responde em áudio, enquanto houver cota.';
const voiceIdHelp =
  'Se deixar em branco, a IA usa uma voz feminina padrão.\n\nPara usar outra voz, crie ou escolha uma no ElevenLabs (serviço de vozes por IA) e cole aqui o ID da voz.';

/** Campos da aba "Como a IA responde". Os valores ficam nos próprios campos do formulário. */
export function RuleBehaviorPanel({
  state,
  actions,
}: {
  state: BehaviorPanelState;
  actions: BehaviorPanelActions;
}) {
  const solo = state.teamStructure === 'solo';
  const hideCard = state.objective === 'qualify_handoff';
  const support = state.objective === 'support_triage';
  const hidePricing =
    hideCard || support || (state.objective === 'schedule_service' && state.onlyFreeServices);
  const productPricing = state.objective === 'sell_link';
  const showPhone = !hideCard && state.fallback === 'contato_suporte';
  return (
    <div class="flex flex-col gap-4">
      <p class="m-0 text-sm text-pz-muted">
        Estes ajustes se aplicam aos canais que usarem esta regra.
      </p>
      <FormSection title="Tom e mensagens">
        <div class="grid items-start gap-4 sm:grid-cols-2">
          <SelectField
            id="ruleBehaviorTone"
            name="tone"
            label="Tom de voz"
            options={[
              { value: '', label: 'Padrão (adaptativo ao cliente)' },
              { value: 'acolhedor', label: 'Acolhedor e gentil' },
              { value: 'sofisticado', label: 'Sofisticado e caloroso' },
              { value: 'tecnico', label: 'Técnico e objetivo' },
            ]}
          />
          <InputField
            id="ruleBehaviorDelay"
            name="response_delay_seconds"
            label="Esperar quantos segundos antes de responder"
            help={delayHelp}
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={4}
            placeholder="Automático"
            inputClass="max-w-[8rem]"
          />
        </div>
        <TextAreaField
          id="ruleBehaviorEmoji"
          name="emoji_style"
          label="Uso de emojis"
          rows={2}
          maxLength={limits.emoji_style}
          placeholder="Ex. Use emojis apenas na saudação"
        />
      </FormSection>
      <FormSection title="Respostas em áudio" help={voiceHelp}>
        <div class="grid items-start gap-4 sm:grid-cols-2">
          <SelectField
            id="ruleBehaviorVoice"
            name="voice_replies"
            label="Você quer que a IA responda com voz?"
            options={[
              { value: '', label: 'Não' },
              { value: 'true', label: 'Sim' },
            ]}
          />
        </div>
        <InputField
          id="ruleBehaviorVoiceId"
          name="voice_id"
          label="Voz personalizada (opcional)"
          help={voiceIdHelp}
          maxLength={limits.voice_id}
          autoComplete="off"
          placeholder="Deixe em branco para usar a voz padrão"
          inputClass="max-w-sm"
        />
      </FormSection>
      <FormSection
        title={support ? 'Encaminhamento' : 'Preços e encaminhamento'}
        hidden={hideCard}
        data-pricing-handoff-card
      >
        <div data-pricing-behavior-field hidden={hidePricing}>
          <SelectField
            id="ruleBehaviorPrice"
            name="price_strategy"
            label="Como falar sobre preços"
            hidden={productPricing}
            disabled={hidePricing || productPricing}
            shell={{ 'data-pricing-options': 'general' }}
            options={[
              {
                value: 'direto',
                label: 'Falar abertamente sobre preços de forma direta',
                selected: true,
              },
              { value: 'nunca', label: 'Nunca falar sobre preços' },
              { value: 'avaliacao', label: 'Falar que o preço depende de avaliação presencial' },
            ]}
          />
          <SelectField
            id="ruleBehaviorProductPrice"
            name="price_strategy"
            label="Como falar sobre preços"
            hidden={!productPricing}
            disabled={hidePricing || !productPricing}
            shell={{ 'data-pricing-options': 'product' }}
            options={[
              { value: 'direto', label: 'Falar sobre preços de forma direta e objetiva' },
              { value: 'valor_produto', label: 'Informar o preço e reforçar o valor do produto' },
            ]}
          />
        </div>
        <SelectField
          id="ruleBehaviorFallback"
          name="unfilled_fallback"
          label="Quando a IA não souber responder, o que ela deve fazer?"
          disabled={hideCard}
          onChange={(event) =>
            actions.onFallback(
              event.currentTarget.value === 'contato_suporte'
                ? 'contato_suporte'
                : 'aguardar_especialista',
            )
          }
          options={[
            {
              value: 'aguardar_especialista',
              label: solo
                ? 'Pedir para aguardar o seu retorno no mesmo chat (ou avisar sobre o seu horário de atendimento)'
                : 'Pedir para aguardar um especialista no mesmo chat (ou avisar sobre o horário comercial)',
              selected: true,
              'data-fallback-option': 'wait',
            },
            {
              value: 'contato_suporte',
              label: solo
                ? 'Pedir para entrar em contato no seu WhatsApp (enviando o link com a dúvida)'
                : 'Pedir para entrar em contato com o suporte especializado (enviando o link com a dúvida)',
              'data-fallback-option': 'support',
            },
          ]}
        />
        <InputField
          id="ruleBehaviorHandoffPhone"
          type="tel"
          name="handoff_phone"
          label="Telefone do suporte (opcional)"
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={16}
          autoComplete="off"
          inputClass="max-w-[15rem]"
          hidden={!showPhone}
          disabled={!showPhone}
          shell={{ 'data-handoff-phone-field': true }}
        />
      </FormSection>
      <details class="rounded-xl border border-pz-line bg-pz-panel p-5 [&[open]>summary]:mb-4">
        <summary class="cursor-pointer text-base font-semibold text-pz-ink">Avançado</summary>
        <div class="grid sm:grid-cols-2">
          <SelectField
            id="ruleBehaviorEffort"
            name="effort"
            label="Quanto a IA pensa antes de responder"
            help="No automático, o Pazo escolhe por você. A opção Pensa mais deixa as respostas mais cuidadosas em conversas complexas, mas um pouco mais lentas."
            options={[
              { value: '', label: 'Automático' },
              { value: 'low', label: 'Responde mais rápido' },
              { value: 'medium', label: 'Pensa mais' },
            ]}
          />
        </div>
      </details>
    </div>
  );
}
