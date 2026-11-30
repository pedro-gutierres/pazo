import { ruleBehaviorTextLimits as limits } from '../../rules/contract';

function instructions(field: keyof typeof limits, label: string, placeholder = '', rows = 2) {
  return `<label class="pazo-field">${label}<textarea name="${field}" rows="${rows}" maxlength="${limits[field]}" placeholder="${placeholder}"></textarea></label>`;
}

export const ruleBehaviorHtml = `
<section id="ruleBehavior" role="tabpanel" aria-labelledby="ruleBehaviorTab" tabindex="0" hidden>
    <p class="pazo-description">Estes ajustes se aplicam aos canais que usarem esta regra.</p>
    <fieldset class="pazo-rule-section rounded-xl border border-[var(--pazo-line)] bg-[var(--pazo-panel)] p-4 space-y-3">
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
          <span class="flex items-center gap-1">Tempo de espera em segundos<button type="button" class="pazo-inline-help" aria-label="Ajuda sobre tempo de espera em segundos" data-pazo-help="Defina quanto tempo você quer que demore para o cliente receber uma resposta após ele enviar uma mensagem.&#10;&#10;A contagem recomeça a cada nova mensagem. Coloque 0 para resposta imediata ou deixe em branco para ajustar a espera ao tamanho do lote, com limite de 90 segundos." data-pazo-help-hover>?</button></span>
          <input type="text" name="response_delay_seconds" inputmode="numeric" pattern="[0-9]*" maxlength="4" placeholder="Automático" aria-label="Tempo de espera em segundos" class="w-24">
        </div>
      </div>
      ${instructions('emoji_style', 'Uso de emojis', 'Ex. Use emojis apenas na saudação')}
    </fieldset>
    <fieldset class="pazo-rule-section rounded-xl border border-[var(--pazo-line)] bg-[var(--pazo-panel)] p-4 space-y-3">
      <legend class="font-semibold mb-2 flex items-center gap-1.5">Respostas em áudio<button type="button" class="pazo-inline-help" aria-label="Ajuda sobre respostas em áudio" data-pazo-help="O WhatsApp usa áudio se a primeira mensagem respondida da conversa for um áudio e houver cota disponível." data-pazo-help-hover>?</button></legend>
      <div class="grid gap-3 sm:grid-cols-2 items-start">
        <label class="pazo-field">Você quer que a IA responda com voz?
          <select name="voice_replies">
            <option value="">Não</option>
            <option value="true">Sim</option>
          </select>
        </label>
      </div>
      <div class="pazo-field">
        <span class="flex items-center gap-1">Voz personalizada (opcional)<button type="button" class="pazo-inline-help" aria-label="Ajuda sobre voz personalizada" data-pazo-help="Se deixar em branco, a IA usa a voz padrão. Caso queira usar uma voz específica, crie ou escolha uma voz no ElevenLabs e cole o código (ID) dela neste campo." data-pazo-help-hover>?</button></span>
        <input name="voice_id" maxlength="${limits.voice_id}" autocomplete="off" placeholder="Deixe em branco para usar a voz padrão" aria-label="Voz personalizada (opcional)" class="w-full max-w-sm">
      </div>
    </fieldset>
    <fieldset class="pazo-rule-section rounded-xl border border-[var(--pazo-line)] bg-[var(--pazo-panel)] p-4 space-y-3" data-pricing-handoff-card>
      <legend class="font-semibold mb-2">Preços e encaminhamento</legend>
      <div data-pricing-behavior-field>
        <label class="pazo-field" data-pricing-options="general">Como falar sobre preços
          <select name="price_strategy">
            <option value="direto" selected>Falar abertamente sobre preços de forma direta</option>
            <option value="nunca">Nunca falar sobre preços</option>
            <option value="avaliacao">Falar que o preço depende de avaliação presencial</option>
          </select>
        </label>
        <label class="pazo-field" data-pricing-options="product" hidden>Como falar sobre preços
          <select name="price_strategy" disabled>
            <option value="direto">Falar sobre preços de forma direta e objetiva</option>
            <option value="valor_produto">Informar o preço e reforçar o valor do produto</option>
          </select>
        </label>
      </div>
      <label class="pazo-field">Caso a IA não possa, não deva ou não consiga responder uma pergunta, o que ela deve fazer?
        <select name="unfilled_fallback">
          <option value="aguardar_especialista" data-fallback-option="wait" selected>Pedir para aguardar um especialista no mesmo chat (ou avisar sobre o horário comercial)</option>
          <option value="contato_suporte" data-fallback-option="support">Pedir para entrar em contato com o suporte especializado (enviando o link com a dúvida)</option>
        </select>
      </label>
      <label class="pazo-field" data-handoff-phone-field hidden>Telefone do suporte (opcional)
        <input type="tel" name="handoff_phone" inputmode="numeric" pattern="[0-9]*" maxlength="16" autocomplete="off" class="w-full max-w-[15rem]">
      </label>
    </fieldset>
    <details class="pazo-rule-section rounded-xl border border-[var(--pazo-line)] bg-[var(--pazo-panel)] p-4">
      <summary class="font-semibold cursor-pointer">Avançado</summary>
      <label class="pazo-field mt-3">Nível de raciocínio da IA
        <select name="effort">
          <option value="">Automático</option>
          <option value="low">Mais rápido</option>
          <option value="medium">Mais detalhado</option>
        </select>
      </label>
      <p class="pazo-field-hint">No automático, a IA escolhe o nível ideal para cada regra. Use "Mais detalhado" em atendimentos com várias perguntas ou regras complexas.</p>
    </details>
</section>`;
