import type { SupportedChannel } from '../../channels';

export function funnelChannelFormHtml(channel: SupportedChannel) {
  const markup = `
    <p id="funnelBindingStatus" class="pazo-field-hint" role="status" hidden></p>
    <form id="funnelBindingForm" class="space-y-4" hidden>
        <div class="space-y-3">
          <label class="pazo-field">Funil deste canal
            <select id="channelFunnel" aria-describedby="funnelBindingHint"><option value="">Sem funil selecionado</option></select>
          </label>
          <p id="funnelBindingHint" class="pazo-field-hint" aria-live="polite"></p>
          <div class="flex flex-wrap items-center gap-3">
            <button type="button" data-edit-linked-funnel class="pazo-text-button hidden" hidden>Editar funil</button>
          </div>
        </div>
        <div class="pazo-save-bar flex flex-wrap items-center justify-between gap-3">
          <button type="button" data-simulate-linked-funnel class="pazo-secondary">Simular atendimento</button>
          <button type="submit" id="saveFunnelBinding" disabled class="pazo-primary">Salvar vínculo</button>
        </div>
    </form>
`;
  return channel === 'whatsapp' ? markup : markup.replace(/(id|aria-describedby)="([^"]+)"/g, '$1="$2-instagram"');
}
