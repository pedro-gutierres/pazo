import type { RuleBehavior } from '../../rules/contract';
import { channelNames } from '../../shared/dashboard-navigation';
import { existing, fields, objective } from '../rules-page';
import { readBehavior } from './behavior-form';
import { selectedCatalogOrderRef } from './catalog-selection';
import { block } from './objective-fields';
import { html, renderHtml, type TrustedHtml } from '../html';

const toneLabels: Record<string, string> = {
  acolhedor: 'Acolhedor e gentil',
  sofisticado: 'Sofisticado e caloroso',
  clinico: 'Técnico e objetivo',
};

const priceStrategyLabels: Record<string, string> = {
  direto: 'Fala sobre preços de forma direta',
  nunca: 'Não fala sobre preços',
  avaliacao: 'Diz que o preço depende de avaliação presencial',
  a_partir_de: 'Informa o preço a partir de um valor',
  tabela_fixa: 'Informa o preço pela tabela fixa',
  valor_produto: 'Informa o preço e reforça o valor do produto',
};

const fallbackLabels: Record<string, string> = {
  aguardar_especialista: 'Pede para o cliente aguardar um especialista no mesmo chat',
  contato_suporte: 'Pede para o cliente entrar em contato com o suporte especializado',
  avaliacao_presencial: 'Orienta o cliente a fazer uma avaliação presencial',
  contato_secundario: 'Fornece um contato secundário',
  aguardar_humano: 'Pede para o cliente aguardar um atendimento humano',
};

const schedulingPolicyLabels: Record<string, string> = {
  customer_preference: 'Pergunta o dia e o horário de preferência antes de sugerir',
  earliest_available: 'Oferece o horário livre mais próximo',
};

function input(name: string) {
  return fields.querySelector(`[name="${name}"]`) as unknown as HTMLInputElement | null;
}

function select(name: string) {
  return fields.querySelector(`[name="${name}"]`) as unknown as HTMLSelectElement | null;
}

function itemText(id: string, selector: string) {
  const li = fields.querySelector(`[data-catalog-choice][value="${id}"]`)?.closest('li');
  return li?.querySelector(selector)?.textContent?.trim() ?? '';
}

function catalogNames() {
  const names = new Map<string, string>();
  for (const item of Array.from(
    fields.querySelectorAll('[data-catalog-choice]'),
  ) as unknown as HTMLInputElement[]) {
    const label = item.closest('li')?.querySelector('strong')?.textContent?.trim();
    if (label) names.set(item.value, label);
  }
  const service = select('service_id');
  if (service)
    for (const option of Array.from(service.options))
      if (option.value)
        names.set(option.value, option.textContent?.split(' · ')[0].trim() ?? option.value);
  return names;
}

function bullet(label: string, value: string): TrustedHtml {
  return html`<li><strong>${label}:</strong> ${value}</li>`;
}

function bullets(items: TrustedHtml[]): TrustedHtml {
  return html`<ul class="pazo-knowledge-list">${items}</ul>`;
}

function offerContent(): TrustedHtml {
  const names = catalogNames();
  if (objective === 'support_triage')
    return html`<p class="pazo-description"
      >Sem ofertas fixas: a IA usa o catálogo completo do negócio e as perguntas frequentes desta
      regra para responder.</p
    >`;
  if (objective === 'qualify_handoff') {
    const mode = select('attendance_mode')?.value;
    if (mode === 'local_agenda_with_room_link') {
      const service = select('service_id');
      const [name, duration] = (service?.selectedOptions?.[0]?.textContent?.trim() ?? '').split(
        ' · ',
      );
      return html`<p><strong>Reunião:</strong> ${name || 'Serviço ainda não selecionado'}${
        duration ? html` (${duration.trim()})` : ''
      }</p>`;
    }
    if (mode === 'chat') {
      const phone = input('whatsapp_phone')?.value.trim();
      return html`<p><strong>Encaminhamento:</strong> ${
        phone
          ? html`envia o contato de WhatsApp ${phone} para o lead continuar o atendimento.`
          : 'continua o atendimento neste mesmo chat com você ou sua equipe.'
      }</p>`;
    }
    return html`<p class="pazo-description"
      >Escolha como encaminhar ou agendar para a IA saber qual é o próximo passo.</p
    >`;
  }
  const ids = selectedCatalogOrderRef.value;
  if (!ids.length)
    return html`<p class="pazo-description"
      >Nenhuma oferta selecionada ainda. Selecione ao menos um item do catálogo na aba
      Configuração.</p
    >`;
  return html`<ol class="pazo-knowledge-list">${ids.map((id, index) => {
    const name = names.get(id) ?? id;
    const guidance =
      objective === 'sell_link'
        ? ((
            fields
              .querySelector(`[data-catalog-choice][value="${id}"]`)
              ?.closest('li')
              ?.querySelector('[data-catalog-guidance]') as unknown as HTMLTextAreaElement | null
          )?.value.trim() ?? '')
        : '';
    const pricing =
      objective === 'schedule_service'
        ? itemText(id, 'small').includes('Gratuito')
          ? 'Gratuito'
          : ''
        : '';
    return html`<li>
      <strong>${index + 1}º ${name}</strong>
      ${pricing ? html`<span class="pazo-field-hint"> ${pricing}</span>` : ''}
      ${guidance ? html`<p class="pazo-field-hint">Quando oferecer: ${guidance}</p>` : ''}
    </li>`;
  })}</ol>`;
}

function behaviorContent(behavior: RuleBehavior): TrustedHtml {
  const items: TrustedHtml[] = [
    bullet('Tom de voz', behavior.tone ? toneLabels[behavior.tone] : 'Adaptativo ao cliente'),
  ];
  if (behavior.price_strategy)
    items.push(
      bullet(
        'Como fala de preços',
        priceStrategyLabels[behavior.price_strategy] ?? behavior.price_strategy,
      ),
    );
  items.push(
    bullet(
      'Tempo de espera para responder',
      behavior.response_delay_seconds === undefined || behavior.response_delay_seconds === null
        ? 'Automático, conforme o tamanho da mensagem'
        : behavior.response_delay_seconds + ' segundos',
    ),
  );
  items.push(
    bullet(
      'Quando não sabe responder',
      behavior.unfilled_fallback
        ? (fallbackLabels[behavior.unfilled_fallback] ?? behavior.unfilled_fallback)
        : fallbackLabels.aguardar_especialista,
    ),
  );
  if (behavior.voice_replies) items.push(bullet('Respostas em áudio', 'Ativadas'));
  if (existing?.objective_type === 'schedule_service' && existing.steps.delay_tolerance)
    items.push(bullet('Tolerância de atraso', existing.steps.delay_tolerance));
  if (objective === 'qualify_handoff') {
    const mode = select('attendance_mode')?.value;
    if (mode === 'local_agenda_with_room_link') {
      const policy = select('scheduling_policy')?.value;
      items.push(
        bullet(
          'Como marca a reunião',
          policy && schedulingPolicyLabels[policy]
            ? schedulingPolicyLabels[policy]
            : 'Ainda não definido',
        ),
      );
    }
  }
  if (objective === 'support_triage') {
    const escalationInput = fields.querySelector(
      '[name="escalation_rule"]',
    ) as unknown as HTMLTextAreaElement | null;
    const rule = escalationInput?.value.trim();
    if (rule) items.push(bullet('Encaminhar quando', rule));
  }
  return bullets(items);
}

function channelContent(): TrustedHtml {
  const channels = existing?.channels ?? [];
  if (!channels.length)
    return html`<p class="pazo-description">Esta regra ainda não está vinculada a um canal.</p>`;
  return bullets(
    channels.map(
      ({ channel, allow_catalog_actions }) =>
        html`<li><strong>${channelNames[channel]}:</strong> ${
          allow_catalog_actions
            ? 'pode vender e agendar itens do catálogo fora desta regra.'
            : 'só responde dúvidas — não vende, não envia link e não agenda itens fora desta regra.'
        }</li>`,
    ),
  );
}

export function refreshKnowledgePanel() {
  const panel = document.getElementById('ruleKnowledge');
  if (!panel || !objective) return;
  let behavior: RuleBehavior = {};
  try {
    behavior = readBehavior();
  } catch {
    behavior = existing?.behavior ?? {};
  }
  renderHtml(
    panel,
    html`${block('Ofertas prioritárias desta regra', offerContent())}${block(
      'Como a IA se comporta',
      behaviorContent(behavior),
    )}${block('Fora da regra', channelContent())}`,
  );
}
