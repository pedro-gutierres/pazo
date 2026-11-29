import type { SupportedChannel } from '../channels/core/channels';
import {
  button,
  editOpportunity,
  el,
  field,
  localDate,
  money,
  workspaceApi,
  type CrmDetail,
  type FollowupDetail,
} from './crm-widgets';

export function renderChatCrm(
  id: string | null,
  crm: CrmDetail | null | undefined,
  followup: FollowupDetail | null | undefined,
  refresh: () => Promise<void>,
  channel: SupportedChannel = 'whatsapp',
) {
  const panel = document.getElementById('chatCrmDetail');
  const cadence = document.getElementById('chatFollowupDetail');
  if (!panel || !cadence) return;
  panel.hidden = !id || !crm || currentAccess?.modules?.crm !== true;
  cadence.hidden = !id || !followup || currentAccess?.modules?.followup !== true;
  panel.replaceChildren();
  cadence.replaceChildren();
  if (!id) return;
  const save = async (data: object, key?: string) => {
    await workspaceApi(
      '/api/channels/' + channel + '/conversations/' + encodeURIComponent(id) + '/crm',
      'PATCH',
      data,
      key,
    );
    await refresh();
  };
  if (crm && !panel.hidden) {
    const stage = crm.stages.find((item) => item.id === crm.stage_id);
    panel.append(el('h4', 'Oportunidade', 'font-bold'));
    panel.append(el('p', stage?.name ?? '—', 'crm-chip'));
    if (crm.stage_kind === 'won')
      panel.append(
        el(
          'p',
          crm.sale_count ? money(crm.sales_total_cents) : 'Sem venda registrada',
          'pazo-field-hint',
        ),
      );
    if (crm.tags.length) {
      const tags = el('div', undefined, 'flex flex-wrap gap-1');
      for (const tag of crm.tags)
        tags.append(el('span', tag.name + (tag.applied_by === 'ai' ? ' · IA' : ''), 'crm-chip'));
      panel.append(tags);
    }
    const editor = editOpportunity(crm, crm.stages, crm.lost_reasons, save);
    editor.hidden = true;
    const edit = button('Editar estágio e tags', () => {
      editor.hidden = !editor.hidden;
      edit.setAttribute('aria-expanded', String(!editor.hidden));
    });
    edit.setAttribute('aria-expanded', 'false');
    panel.append(edit, editor);
  }
  if (followup && !cadence.hidden) {
    cadence.append(el('h4', 'Follow-up', 'font-bold'));
    const status = el('p', '', 'pazo-field-hint');
    status.setAttribute('role', 'status');
    if (followup.next_scheduled_at)
      cadence.append(
        el('p', 'Próximo envio · ' + localDate(followup.next_scheduled_at), 'pazo-field-hint'),
      );
    const consent = followup.followup_opt_out
      ? 'Contato descadastrado'
      : followup.consent_active
        ? 'Autorização ativa'
        : 'Aguardando autorização';
    cadence.append(el('p', consent, 'pazo-field-hint'));
    if (followup.consent_active && followup.followup_consent_source)
      cadence.append(el('p', followup.followup_consent_source, 'pazo-field-hint'));
    const act = async (control: HTMLButtonElement, data: object) => {
      if (control.disabled) return;
      control.disabled = true;
      status.textContent = '';
      try {
        await save(data);
      } catch (error) {
        status.textContent = error instanceof Error ? error.message : 'Falha ao salvar.';
      } finally {
        control.disabled = false;
      }
    };
    const toggle = button(
      followup.followup_paused ? 'Retomar follow-up' : 'Pausar follow-up',
      () => void act(toggle, { followup_paused: !followup.followup_paused }),
    );
    cadence.append(toggle);
    if (followup.followup_paused)
      cadence.append(
        el('p', 'Ao retomar, a cadência aguarda uma nova interação elegível.', 'pazo-field-hint'),
      );
    if (followup.consent_active) {
      const revoke = button(
        'Registrar descadastro',
        () => void act(revoke, { followup_opt_out: true }),
      );
      cadence.append(revoke);
    } else {
      const form = el('form', undefined, 'space-y-2');
      const source = el('input');
      source.required = true;
      source.maxLength = 160;
      source.placeholder = 'Ex. autorização na conversa';
      const submit = el('button', 'Registrar autorização', 'pazo-primary');
      submit.type = 'submit';
      form.append(field('Origem da autorização do contato', source), submit);
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        void act(submit, { followup_consent_source: source.value.trim() });
      });
      cadence.append(form);
    }
    cadence.append(status);
  }
}
