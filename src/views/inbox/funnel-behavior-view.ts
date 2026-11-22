import { funnelBehaviorTextLimits as limits } from '../../funnel-contract';

function instructions(field: keyof typeof limits, label: string, placeholder = '', rows = 2) {
  return `<label class="pazo-field">${label}<textarea name="${field}" rows="${rows}" maxlength="${limits[field]}" placeholder="${placeholder}"></textarea></label>`;
}

export const funnelBehaviorHtml = `
<details id="funnelBehavior" class="pazo-card" data-collapsible>
  <summary class="cursor-pointer font-semibold">Como a IA responde <span class="pazo-field-hint font-normal">(opcional)</span></summary>
  <div class="mt-4 space-y-4">
    <p class="pazo-description">Estes ajustes se aplicam aos canais que usarem este funil.</p>
    <fieldset class="space-y-3">
      <legend class="font-semibold mb-2">Tom e mensagens</legend>
      <div class="grid gap-3 sm:grid-cols-2">
        <label class="pazo-field">Tom de voz
          <select name="tone">
            <option value="">Padrão (acolhedor)</option>
            <option value="acolhedor">Acolhedor e gentil</option>
            <option value="sofisticado">Sofisticado e caloroso</option>
            <option value="clinico">Técnico e objetivo</option>
          </select>
        </label>
        <label class="pazo-field">Tempo de espera em segundos
          <input type="number" name="response_delay_seconds" min="0" max="180" step="1" placeholder="90" aria-describedby="funnelDelayHint">
        </label>
      </div>
      <p id="funnelDelayHint" class="pazo-field-hint">A contagem recomeça a cada mensagem. Use 0 para responder imediatamente ou deixe em branco para aguardar 90 segundos.</p>
      ${instructions('message_style', 'Tamanho e formato das mensagens', 'Ex. Respostas curtas, com uma pergunta por vez')}
      ${instructions('emoji_style', 'Uso de emojis', 'Ex. Use emojis apenas na saudação')}
      <label class="pazo-checkbox-line"><input type="checkbox" name="split_messages">Dividir respostas em até três mensagens de texto</label>
    </fieldset>
    <fieldset class="space-y-3">
      <legend class="font-semibold mb-2">Respostas em áudio</legend>
      <p class="pazo-field-hint">Disponível no WhatsApp para responder aos áudios recebidos, conforme o plano.</p>
      <label class="pazo-checkbox-line"><input type="checkbox" name="voice_replies">Responder áudios com voz de IA</label>
      <label class="pazo-field">ID da voz no ElevenLabs
        <input name="voice_id" maxlength="${limits.voice_id}" autocomplete="off" placeholder="Deixe em branco para usar a voz padrão">
      </label>
    </fieldset>
    <fieldset class="space-y-3">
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
    <fieldset class="space-y-3">
      <legend class="font-semibold mb-2">Instruções da IA</legend>
      ${instructions('custom_instructions', 'Instruções adicionais')}
      ${instructions('advanced_prompt', 'Instruções avançadas', '', 4)}
      <p class="pazo-field-hint">Variáveis disponíveis <code>{{nome_negocio}}</code>, <code>{{horarios}}</code>, <code>{{endereco}}</code> e <code>{{link}}</code>.</p>
    </fieldset>
  </div>
</details>`;
