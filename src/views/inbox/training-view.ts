export const INBOX_TRAINING_VIEW_HTML = `
<main id="viewConfig" class="flex-1 overflow-y-auto custom-scroll p-4 lg:p-8 hidden bg-neutral-50 dark:bg-[#101010] relative">
  <div class="pazo-view-content max-w-5xl mx-auto space-y-6">
    <div class="pazo-page-heading"><div><p class="pazo-description">Defina como a IA conversa e conduz o atendimento neste canal. Dados e políticas comuns ficam em Configurações do Negócio.</p></div></div>
    <p id="studioChannelStatus" class="pazo-field-hint" role="status" hidden></p>
    <form id="clinicConfigForm"  class="space-y-6">
        <details class="pazo-training-section" open><summary>Objetivo do atendimento</summary><div class="pazo-training-body space-y-4">
          <label class="pazo-field">O que a IA deve fazer quando alguém demonstra interesse neste canal?
            <select id="cfgObjective">
              <option value="">Escolha um objetivo</option>
              <option value="schedule">Agendar um horário</option>
              <option value="qualify_handoff">Qualificar e encaminhar à equipe</option>
              <option value="sell_link">Enviar link de compra</option>
              <option value="support_triage">Fazer triagem de suporte</option>
            </select>
          </label>
          <div data-attendance-objective="sell_link" class="hidden space-y-3">
            <label class="pazo-field">Link de compra<input id="cfgConversionUrl" type="url" maxlength="2048" placeholder="https://"></label>
            <label class="pazo-field">Quando a IA deve enviar o link?<textarea id="cfgConversionGuidance" rows="2" maxlength="500"></textarea></label>
          </div>
          <div data-attendance-objective="qualify_handoff" class="hidden space-y-2">
            <label class="pazo-field">Quando a equipe deve assumir?<textarea id="cfgHandoffRules" rows="3" maxlength="2000" placeholder="Ex.: depois de coletar cidade e média da conta de luz"></textarea></label>
            <p class="pazo-field-hint">A IA pausa ao encaminhar e a equipe assume na própria conversa.</p>
            <button type="button" class="pazo-text-button" onclick="selectNavigationTab('attendance-base')">Editar perguntas compartilhadas</button>
          </div>
          <div data-attendance-objective="schedule" class="hidden space-y-2">
            <label class="pazo-field">Como conduzir ao agendamento<textarea id="cfgBookingGuidance" rows="2" placeholder="Inclua orientações sobre local ou link de reunião, quando aplicável"></textarea></label>
            <p class="pazo-field-hint">Salve o objetivo e conclua a disponibilidade em Atendimento IA.</p>
          </div>
        </div></details>
        <details class="pazo-training-section"><summary>Espera e agrupamento de mensagens</summary><div class="pazo-training-body space-y-3">
          <label class="pazo-field">Tempo de espera antes de responder (segundos)
            <input id="cfgResponseDelay" type="number" min="0" max="180" step="1" value="90" required aria-describedby="cfgResponseDelayHint">
          </label>
          <p id="cfgResponseDelayHint" class="pazo-field-hint">A cada nova mensagem, a IA aguarda o período escolhido antes de responder ao conjunto. Use 0 para responder imediatamente.</p>
          <div class="flex flex-wrap gap-2">${[0,15,30,60,90].map(seconds => `<button type="button" class="pazo-secondary" data-response-delay="${seconds}" aria-pressed="${seconds === 90}">${seconds}s</button>`).join('')}</div>
          <label class="pazo-checkbox-line"><input id="cfgSplitMessages" type="checkbox">Dividir respostas em até três mensagens curtas de texto</label>
        </div></details>
        <details class="pazo-training-section"><summary>Prompt Avançado</summary><div class="pazo-training-body space-y-2">
          <label class="pazo-field">Instruções avançadas<textarea id="cfgAdvancedPrompt" rows="6" maxlength="4000" aria-describedby="cfgAdvancedPromptHint"></textarea></label>
          <p id="cfgAdvancedPromptHint" class="pazo-field-hint">Variáveis disponíveis <code>{{nome_negocio}}</code>, <code>{{horarios}}</code>, <code>{{endereco}}</code> e <code>{{link}}</code>.</p>
        </div></details>
        <div class="pazo-card space-y-4"><h3 class="text-sm font-semibold">Quando faltar uma informação</h3><p class="pazo-description">Escolha como a IA deve encaminhar perguntas sem resposta nos dados do negócio.</p>
          <div class="pt-3 border-t border-neutral-500/20 space-y-2">
            <span class="block text-xs font-bold text-neutral-800 dark:text-neutral-200">
              Encaminhamento padrão
            </span>
            <div class="grid grid-cols-1 md:grid-cols-3 gap-2.5 pt-1 text-xs">
              <label class="flex items-start gap-2.5 p-3 rounded-xl border border-neutral-200 dark:border-neutral-700/60 bg-white/70 dark:bg-neutral-900/60 cursor-pointer hover:border-neutral-500 transition">
                <input type="radio" name="unfilledFallbackRadio" value="avaliacao" checked class="mt-0.5 text-[var(--pazo-accent)] focus:ring-0">
                <div class="text-[11px] leading-snug">
                  <span class="font-bold text-neutral-900 dark:text-white block mb-0.5">Orientar um atendimento inicial</span>
                  <span class="text-neutral-500 dark:text-neutral-400">Explica que a dúvida será esclarecida no atendimento inicial.</span>
                </div>
              </label>

              <label class="flex items-start gap-2.5 p-3 rounded-xl border border-neutral-200 dark:border-neutral-700/60 bg-white/70 dark:bg-neutral-900/60 cursor-pointer hover:border-neutral-500 transition">
                <input type="radio" name="unfilledFallbackRadio" value="contato_secundario" class="mt-0.5 text-[var(--pazo-accent)] focus:ring-0">
                <div class="text-[11px] leading-snug">
                  <span class="font-bold text-neutral-900 dark:text-white block mb-0.5">Indicar outro contato</span>
                  <span class="text-neutral-500 dark:text-neutral-400">Fornece o contato de apoio cadastrado abaixo.</span>
                </div>
              </label>

              <label class="flex items-start gap-2.5 p-3 rounded-xl border border-neutral-200 dark:border-neutral-700/60 bg-white/70 dark:bg-neutral-900/60 cursor-pointer hover:border-neutral-500 transition">
                <input type="radio" name="unfilledFallbackRadio" value="aguardar_humano" class="mt-0.5 text-[var(--pazo-accent)] focus:ring-0">
                <div class="text-[11px] leading-snug">
                  <span class="font-bold text-neutral-900 dark:text-white block mb-0.5">Chamar a equipe</span>
                  <span class="text-neutral-500 dark:text-neutral-400">Pede para aguardar atendimento humano nesta conversa.</span>
                </div>
              </label>
            </div>
          </div>
        </div>

        <details class="pazo-training-section" open><summary id="studioToneHeading">Tom e resposta por voz</summary><div class="pazo-training-body">            <div>
              <label class="block font-semibold mb-1 text-neutral-700 dark:text-neutral-300">Tom de Voz da Secretária IA</label>
              <select id="cfgTone"
                class="w-full px-3.5 py-2.5 bg-neutral-50 dark:bg-neutral-800/80 border border-neutral-200 dark:border-neutral-700/60 rounded-xl text-neutral-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-[var(--pazo-accent)] font-medium">
                <option value="acolhedor">🌸 Acolhedor & Gentil (Caloroso e empático)</option>
                <option value="sofisticado">✨ Sofisticado & Exclusivo (Boutique, foco em estética de alto padrão)</option>
                <option value="clinico">🩺 Clínico & Técnico (Objetivo, seguro, rigor científico e formal)</option>
              </select>
              <div id="studioVoiceOptions"><label class="pazo-checkbox-line mt-3"><input id="cfgVoiceReplies" type="checkbox">Responder áudios com voz de IA</label>
              <label class="pazo-field mt-3">ID da voz (ElevenLabs)<input id="cfgVoiceId" type="text" maxlength="128" autocomplete="off"></label>
              <p class="pazo-field-hint">Deixe o ID em branco para usar a voz padrão. Disponível nos planos Pro e Ultra, dentro do limite mensal. Ao atingir o limite, a IA responde em texto.</p></div>
            </div></div></details>
        <details class="pazo-training-section"><summary>Formato e condução da conversa</summary><div class="pazo-training-body grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <label class="pazo-field">Tamanho e formato das mensagens<textarea id="cfgMessageStyle" rows="2" placeholder="Ex: mensagens curtas, uma pergunta por vez"></textarea></label>
          <label class="pazo-field">Uso de emojis<textarea id="cfgEmojiStyle" rows="2" placeholder="Ex: poucos emojis, somente quando fizer sentido"></textarea></label>
          <label class="pazo-field">Instruções adicionais do canal<textarea id="cfgChannelInstructions" rows="2" placeholder="Orientações específicas deste canal"></textarea></label>
        </div></details>
        <!-- CARD 3: ESTRATÉGIA COMERCIAL DE PREÇOS & AVALIAÇÃO -->
        <details class="pazo-training-section"><summary>Como falar sobre preços</summary><div class="pazo-training-body">

          <div class="space-y-2.5 text-xs">
            <label class="flex items-start gap-3 p-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-800/40 cursor-pointer hover:border-neutral-500 transition">
              <input type="radio" name="priceStrategyRadio" value="avaliacao" checked class="mt-0.5 text-[var(--pazo-accent)] focus:ring-0">
              <div>
                <span class="font-bold text-neutral-900 dark:text-white block">🔒 Apenas no atendimento inicial (Recomendado)</span>
                <span class="text-[11px] text-neutral-500 dark:text-neutral-400">A IA nunca dá preços na conversa. Explica com elegância que cada caso é único e conduz ao atendimento inicial.</span>
              </div>
            </label>

            <label class="flex items-start gap-3 p-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-800/40 cursor-pointer hover:border-neutral-500 transition">
              <input type="radio" name="priceStrategyRadio" value="a_partir_de" class="mt-0.5 text-[var(--pazo-accent)] focus:ring-0">
              <div>
                <span class="font-bold text-neutral-900 dark:text-white block">📊 Informar Faixa Inicial ("A partir de R$...")</span>
                <span class="text-[11px] text-neutral-500 dark:text-neutral-400">A IA passa um valor base de referência mas reforça que o atendimento inicial é indispensável para a proposta definitiva.</span>
              </div>
            </label>

            <label class="flex items-start gap-3 p-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-800/40 cursor-pointer hover:border-neutral-500 transition">
              <input type="radio" name="priceStrategyRadio" value="tabela_fixa" class="mt-0.5 text-[var(--pazo-accent)] focus:ring-0">
              <div>
                <span class="font-bold text-neutral-900 dark:text-white block">🏷️ Tabela Fixa Aberta</span>
                <span class="text-[11px] text-neutral-500 dark:text-neutral-400">A IA informa diretamente os valores praticados para quem perguntar e já oferece horários para fechar.</span>
              </div>
            </label>
          </div>

          <div class="pt-2">
            <label class="block font-semibold mb-1 text-neutral-700 dark:text-neutral-300 text-xs">
              Orientações para comunicar preços neste canal
            </label>
            <p class="text-[11px] text-neutral-500 dark:text-neutral-400 mb-1.5">
              Explique como apresentar os preços já cadastrados no negócio, sem alterar valores ou condições.
            </p>
            <textarea id="cfgPricesNote" rows="4" placeholder="Explique quando informar os preços cadastrados e quando orientar o atendimento inicial."
              class="w-full px-3.5 py-2.5 bg-neutral-50 dark:bg-neutral-800/80 border border-neutral-200 dark:border-neutral-700/60 rounded-xl text-neutral-900 dark:text-white text-xs focus:outline-none focus:ring-1 focus:ring-[var(--pazo-accent)] leading-relaxed"></textarea>
          </div>
        </div></details>

        <!-- CARD 7: ENCAMINHAMENTO DE CONTATO PÓS-AGENDAMENTO -->
        <details data-agenda-only class="pazo-training-section"><summary>Contato após o agendamento</summary><div class="pazo-training-body">

          <label class="flex items-start gap-3 p-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-800/40 cursor-pointer hover:border-neutral-500 transition">
            <input type="checkbox" id="cfgSendSecondaryContact" class="mt-0.5 rounded text-[var(--pazo-accent)] focus:ring-0 w-4 h-4 cursor-pointer">
            <div class="text-xs space-y-1">
              <span class="font-bold text-neutral-900 dark:text-white block">
                Ao concluir um agendamento, a IA deve encaminhar o contato secundário do negócio?
              </span>
              <p class="text-[11px] text-neutral-500 dark:text-neutral-400 leading-relaxed">
                Se marcado, a IA compartilha o contato secundário após confirmar o agendamento.
              </p>
            </div>
          </label>
        </div></details>

        <p class="pazo-note" data-attendance-active-notice hidden>O atendimento está ativo neste negócio. Se este salvamento resolver a última pendência do canal, ele pode começar a responder.</p>
        <div class="pazo-save-bar flex flex-wrap items-center justify-between gap-3">
          <button type="button" data-config-nav="simulation" class="pazo-secondary">Simular atendimento</button>
          <button type="submit" id="btnSaveConfig" disabled class="pazo-primary"><span id="btnSaveConfigText">Salvar parâmetros</span></button>
        </div>
    </form>
  </div>
</main>`;
