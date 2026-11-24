import { funnelBehaviorTextLimits as limits } from '../../funnel-contract';

function instructions(field: keyof typeof limits, label: string, placeholder = '', rows = 2) {
  return `<label class="pazo-field">${label}<textarea name="${field}" rows="${rows}" maxlength="${limits[field]}" placeholder="${placeholder}"></textarea></label>`;
}

export const funnelBehaviorHtml = `
<section id="funnelBehavior" role="tabpanel" aria-labelledby="funnelBehaviorTab" tabindex="0" hidden>
    <p class="pazo-description">Estes ajustes se aplicam aos canais que usarem este funil.</p>
    <fieldset class="pazo-funnel-section rounded-xl border border-[var(--pazo-line)] bg-[var(--pazo-panel)] p-4 space-y-3">
      <legend class="font-semibold mb-2">Tom e mensagens</legend>
      <div class="grid gap-3 sm:grid-cols-2 items-start">
        <label class="pazo-field">Tom de voz
          <select name="tone">
            <option value="">Padrão (adaptativo ao cliente)</option>
            <option value="acolhedor">Acolhedor e gentil</option>
            <option value="sofisticado">Sofisticado e caloroso</option>
            <option value="clinico">Técnico e objetivo</option>
          </select>
        </label>
        <div class="pazo-field">
          <span class="flex items-center gap-1">Tempo de espera em segundos<button type="button" class="pazo-inline-help" aria-label="Ajuda sobre tempo de espera em segundos" data-pazo-help="Defina quanto tempo você quer que demore para o cliente receber uma resposta após ele enviar uma mensagem.&#10;&#10;A contagem recomeça a cada nova mensagem. Coloque 0 para resposta imediata ou deixe em branco para usar o tempo padrão de 90 segundos." data-pazo-help-hover>?</button></span>
          <input type="text" name="response_delay_seconds" inputmode="numeric" pattern="[0-9]*" maxlength="4" placeholder="90" aria-label="Tempo de espera em segundos" class="w-24">
        </div>
      </div>
      ${instructions('emoji_style', 'Uso de emojis', 'Ex. Use emojis apenas na saudação')}
    </fieldset>
    <fieldset class="pazo-funnel-section rounded-xl border border-[var(--pazo-line)] bg-[var(--pazo-panel)] p-4 space-y-3">
      <legend class="font-semibold mb-2 flex items-center gap-1.5">Respostas em áudio<button type="button" class="pazo-inline-help" aria-label="Ajuda sobre respostas em áudio" data-pazo-help="Defina se você quer que a IA responda os clientes usando voz humana real durante o atendimento neste funil.&#10;&#10;Disponível no WhatsApp, conforme a cota do seu plano." data-pazo-help-hover>?</button></legend>
      <div class="grid gap-3 sm:grid-cols-2 items-start">
        <label class="pazo-field">Você quer que a IA responda com voz?
          <select name="voice_replies">
            <option value="">Não</option>
            <option value="true">Sim</option>
          </select>
        </label>
        <label class="pazo-field" data-voice-percentage-field hidden>Frequência de respostas em voz
          <select name="voice_reply_percentage">
            <option value="25">25% da conversa</option>
            <option value="50">50% da conversa</option>
            <option value="75">75% da conversa</option>
            <option value="100">100% da conversa</option>
          </select>
        </label>
      </div>
      <div class="pazo-field">
        <span class="flex items-center gap-1">ID da voz no ElevenLabs<button type="button" class="pazo-inline-help" aria-label="Ajuda sobre ID da voz no ElevenLabs" data-pazo-help="Você pode definir uma voz específica que deseje usar — ela precisa estar cadastrada no ElevenLabs para funcionar corretamente.&#10;&#10;Caso deseje criar ou escolher uma voz específica, acesse o ElevenLabs e cole o ID da voz neste campo. Se deixar em branco, será usada uma voz feminina padrão." data-pazo-help-hover>?</button></span>
        <input name="voice_id" maxlength="${limits.voice_id}" autocomplete="off" placeholder="Deixe em branco para usar a voz padrão" aria-label="ID da voz no ElevenLabs">
      </div>
    </fieldset>
    <fieldset class="pazo-funnel-section space-y-3">
      <legend class="font-semibold mb-2">Preços, encaminhamento e agendamento</legend>
      <label class="pazo-field">Como informar preços
        <select name="price_strategy">
          <option value="">Usar a orientação padrão</option>
          <option value="avaliacao">Encaminhar à equipe para definir o orçamento</option>
          <option value="a_partir_de">Informar os valores de referência cadastrados</option>
          <option value="tabela_fixa">Informar os valores cadastrados para cada serviço</option>
        </select>
      </label>
      ${instructions('prices_note', 'Orientações sobre preços', 'Ex. Explique o que está incluído e quando pedir orçamento')}
      <label class="pazo-field">Quando faltar uma informação
        <select name="unfilled_fallback">
          <option value="">Usar a orientação padrão</option>
          <option value="aguardar_humano">Orientar a falar com a equipe</option>
          <option value="contato_secundario">Informar o contato secundário da equipe</option>
          <option value="avaliacao_presencial">Orientar a tirar dúvidas na avaliação presencial (saúde com Agenda)</option>
        </select>
      </label>
      ${instructions('booking_guidance', 'Como conduzir o agendamento', 'Ex. Explique como chegar ou acessar a reunião')}
      <label class="pazo-checkbox-line"><input type="checkbox" name="send_secondary_contact_on_finish">Compartilhar o contato secundário da equipe ao concluir o agendamento</label>
    </fieldset>
    <fieldset class="pazo-funnel-section space-y-3">
      <legend class="font-semibold mb-2">Instruções da IA</legend>
      ${instructions('custom_instructions', 'Instruções adicionais')}
      ${instructions('advanced_prompt', 'Instruções avançadas', '', 4)}
      <p class="pazo-field-hint">Variáveis disponíveis <code>{{nome_negocio}}</code>, <code>{{horarios}}</code>, <code>{{endereco}}</code> e <code>{{link}}</code>.</p>
    </fieldset>
</section>`;
