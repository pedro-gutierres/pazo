import {
  button,
  editOpportunity,
  el,
  field,
  money,
  option,
  select,
  workspaceApi,
  type Card,
  type Stage,
} from './crm-widgets';

type Pipeline = {
  stages: Stage[];
  revision: string;
  lost_reasons: string[];
  cards: Card[];
  tags: { id: string; name: string }[];
  totals: { stage_id: string; count: number; value_cents: number }[];
  page_size: number;
};
const filters = document.getElementById('crmFilters') as HTMLFormElement | null;
const board = document.getElementById('crmBoard');
const status = document.getElementById('crmStatus');
const dialog = document.getElementById('crmDialog') as HTMLDialogElement | null;
let mode: 'kanban' | 'list' = 'kanban';
let page = 1;
let stagePages = new Map<string, number>();
let current: Pipeline | undefined;
let requestSeq = 0;

function openDialog(title: string, content: HTMLElement) {
  if (!dialog) return;
  document.getElementById('crmDialogTitle')!.textContent = title;
  document.getElementById('crmDialogContent')!.replaceChildren(content);
  if (!dialog.open) dialog.showModal();
}

function edit(card: Card, target?: string) {
  if (!current) return;
  const editor = editOpportunity(
    card,
    current.stages,
    current.lost_reasons,
    async (data, key) => {
      await workspaceApi(
        '/api/channels/' +
          encodeURIComponent(card.channel!) +
          '/conversations/' +
          encodeURIComponent(card.id!) +
          '/crm',
        'PATCH',
        data,
        key,
      );
      dialog?.close();
      await reload();
    },
    target,
  );
  openDialog(card.contact_name || card.external_contact_id || 'Oportunidade', editor);
}

function cardElement(card: Card) {
  const item = el('article', undefined, 'crm-card');
  item.draggable = mode === 'kanban';
  item.addEventListener('dragstart', (event) => {
    event.dataTransfer?.setData('text/plain', card.id!);
  });
  item.append(el('strong', card.contact_name || card.external_contact_id || 'Contato'));
  const channel = card.channel;
  if (channel === 'whatsapp' || channel === 'instagram') {
    const badge = el('span', undefined, 'pazo-channel-pill');
    badge.dataset.channelTheme = channel;
    const icon = el('i', undefined, 'fa-brands fa-' + channel);
    icon.setAttribute('aria-hidden', 'true');
    badge.append(icon, document.createTextNode(channel === 'instagram' ? 'Instagram' : 'WhatsApp'));
    item.append(badge);
  }
  const stage = current?.stages.find((entry) => entry.id === card.stage_id);
  if (mode === 'list') item.append(el('p', stage?.name ?? '—', 'pazo-field-hint'));
  const source =
    card.attribution_campaign ||
    (card.attribution_source === 'meta_ctwa'
      ? 'Anúncio Meta'
      : card.attribution_source === 'meta_instagram'
        ? 'Anúncio no Instagram'
        : card.attribution_source === 'organic'
          ? 'Orgânica'
          : '');
  if (source) item.append(el('span', source, 'crm-chip'));
  item.append(
    el(
      'p',
      card.stage_kind === 'won' && !card.sale_count
        ? 'Sem venda registrada'
        : money(card.display_value_cents ?? 0),
      'pazo-field-hint',
    ),
  );
  if (card.lost_reason) item.append(el('p', card.lost_reason, 'pazo-field-hint'));
  if (card.tags.length) {
    const chips = el('div', undefined, 'flex flex-wrap gap-1');
    for (const tag of card.tags)
      chips.append(el('span', tag.name + (tag.applied_by === 'ai' ? ' · IA' : ''), 'crm-chip'));
    item.append(chips);
  }
  const actions = el('div', undefined, 'flex flex-wrap gap-2');
  actions.append(button('Editar', () => edit(card)));
  if (channel === 'whatsapp' || channel === 'instagram')
    actions.append(button('Abrir chat', () => void window.openCrmChat?.(card.id!, channel)));
  item.append(actions);
  return item;
}

function query(currentPage: number) {
  const params = new URLSearchParams();
  if (filters)
    for (const [key, value] of new FormData(filters))
      if (typeof value === 'string' && value) params.set(key, value);
  if (!currentAccess?.modules?.tracking) params.delete('source');
  params.set('page', String(currentPage));
  if (mode === 'kanban') {
    params.set('view', 'kanban');
    params.set('stage_pages', JSON.stringify(Object.fromEntries(stagePages)));
  }
  return '/api/workspace/crm/pipeline?' + params;
}

async function reload() {
  if (!board || !status || !filters) return;
  const seq = ++requestSeq;
  status.textContent = 'Carregando funil…';
  try {
    const result = await workspaceApi<Pipeline>(query(mode === 'list' ? page : 1));
    const columns =
      mode === 'kanban'
        ? result.stages.map((stage) => {
            const stagePage = stagePages.get(stage.id) ?? 1;
            const count = result.totals.find((row) => row.stage_id === stage.id)?.count ?? 0;
            const cards = result.cards.filter((card) => card.stage_id === stage.id);
            return { stage, stagePage, count, cards };
          })
        : [];
    if (seq !== requestSeq) return;
    current = result;
    const tag = filters.getElementsByTagName('select')[0];
    const chosen = tag.value;
    tag.replaceChildren(
      option('Todas', ''),
      ...result.tags.map((item) => option(item.name, item.id)),
    );
    tag.value = result.tags.some((item) => item.id === chosen) ? chosen : '';
    document.getElementById('crmSourceFilter')!.hidden = currentAccess?.modules?.tracking !== true;
    document.getElementById('crmKanban')!.setAttribute('aria-pressed', String(mode === 'kanban'));
    document.getElementById('crmList')!.setAttribute('aria-pressed', String(mode === 'list'));
    board.className = mode === 'kanban' ? 'crm-board' : 'space-y-3';
    board.replaceChildren();
    const paging = document.getElementById('crmPaging')!;
    paging.replaceChildren();
    if (mode === 'list') {
      for (const card of result.cards) board.append(cardElement(card));
      const total = result.totals.reduce((sum, row) => sum + row.count, 0);
      if (!total) board.append(el('p', 'Nenhuma oportunidade encontrada.', 'pazo-field-hint'));
      const summary = el('div', undefined, 'flex flex-wrap gap-2');
      for (const stage of result.stages)
        summary.append(
          el(
            'span',
            stage.name +
              ' · ' +
              money(result.totals.find((row) => row.stage_id === stage.id)?.value_cents ?? 0),
            'crm-chip',
          ),
        );
      board.insertBefore(summary, board.firstChild);
      renderPaging(paging, page, total, result.page_size, (next) => {
        page = next;
        void reload();
      });
    } else {
      const visible = new Map(
        columns.flatMap((column) => column.cards.map((card) => [card.id, card] as const)),
      );
      for (const { stage, stagePage, count, cards } of columns) {
        const column = el('section', undefined, 'crm-column');
        const heading = el('header', undefined, 'crm-column-heading');
        const name = el('h2', stage.name, 'font-bold');
        heading.style.borderColor = stage.color;
        heading.append(
          name,
          el(
            'p',
            count +
              ' · ' +
              money(result.totals.find((row) => row.stage_id === stage.id)?.value_cents ?? 0),
            'pazo-field-hint',
          ),
        );
        column.append(heading);
        for (const card of cards) column.append(cardElement(card));
        if (!count) column.append(el('p', 'Sem oportunidades', 'pazo-field-hint'));
        renderPaging(column, stagePage, count, result.page_size, (next) => {
          stagePages.set(stage.id, next);
          void reload();
        });
        column.addEventListener('dragover', (event) => event.preventDefault());
        column.addEventListener('drop', (event) => {
          event.preventDefault();
          const card = visible.get(event.dataTransfer?.getData('text/plain'));
          if (card && card.stage_id !== stage.id) edit(card, stage.id);
        });
        board.append(column);
      }
    }
    status.textContent = '';
  } catch (error) {
    if (seq === requestSeq)
      status.textContent =
        error instanceof Error ? error.message : 'Não foi possível carregar o funil.';
  }
}

function renderPaging(
  root: HTMLElement,
  currentPage: number,
  count: number,
  pageSize: number,
  change: (value: number) => void,
) {
  if (count <= pageSize && currentPage === 1) return;
  const row = el('div', undefined, 'flex flex-wrap gap-2');
  const previous = button('Anterior', () => change(currentPage - 1));
  previous.disabled = currentPage === 1;
  const next = button('Próxima', () => change(currentPage + 1));
  next.disabled = currentPage * pageSize >= count;
  row.append(previous, next);
  root.append(row);
}

function manageStages() {
  if (!current) return;
  const existing = current;
  const draft = existing.stages.map((stage) => ({ ...stage }));
  const removed: Stage[] = [];
  const targets: Record<string, string> = {};
  const form = el('form', undefined, 'space-y-3');
  const rows = el('div', undefined, 'space-y-3');
  const status = el('p', '', 'pazo-field-hint');
  status.setAttribute('role', 'status');
  const draw = () => {
    rows.replaceChildren();
    draft.forEach((stage, index) => {
      const row = el('div', undefined, 'crm-card');
      const name = el('input');
      name.required = true;
      name.maxLength = 70;
      name.value = stage.name;
      name.addEventListener('input', () => {
        stage.name = name.value;
      });
      const type = select(
        [
          { value: 'open', label: 'Aberto' },
          { value: 'won', label: 'Ganho' },
          { value: 'lost', label: 'Perdido' },
        ],
        stage.kind,
      );
      type.disabled = Boolean(stage.id);
      type.addEventListener('change', () => {
        stage.kind = type.value as Stage['kind'];
        if (stage.kind !== 'open') {
          stage.is_default_initial = 0;
          stage.is_system_booking = 0;
        }
        draw();
      });
      const color = el('input');
      color.type = 'color';
      color.className = 'w-16';
      color.value = stage.color;
      color.addEventListener('input', () => {
        stage.color = color.value;
      });
      row.append(field('Nome', name), field('Tipo', type), field('Cor', color));
      if (stage.kind === 'open')
        for (const [label, prop] of [
          ['Estágio inicial', 'is_default_initial'],
          ['Estágio de agendamento', 'is_system_booking'],
        ] as const) {
          const control = el('input');
          control.type = 'checkbox';
          control.checked = Boolean(stage[prop]);
          control.addEventListener('change', () => {
            draft.forEach((item) => {
              item[prop] = item === stage && control.checked ? 1 : 0;
            });
            draw();
          });
          row.append(field(label, control));
        }
      const move = (offset: number) => {
        const next = index + offset;
        if (next < 0 || next >= draft.length) return;
        [draft[index], draft[next]] = [draft[next], draft[index]];
        draw();
      };
      const actions = el('div', undefined, 'flex flex-wrap gap-2');
      const up = button('Subir', () => move(-1));
      up.disabled = index === 0;
      const down = button('Descer', () => move(1));
      down.disabled = index === draft.length - 1;
      actions.append(
        up,
        down,
        button('Remover', () => {
          draft.splice(index, 1);
          if (stage.id) removed.push(stage);
          draw();
        }),
      );
      row.append(actions);
      rows.append(row);
    });
    for (const stage of removed) {
      const to = select(
        [
          { value: '', label: 'Sem destino, se estiver vazio' },
          ...draft
            .filter((item) => item.kind === stage.kind && item.id)
            .map((item) => ({ value: item.id, label: item.name })),
        ],
        targets[stage.id] || '',
      );
      to.addEventListener('change', () => {
        targets[stage.id] = to.value;
      });
      rows.append(field('Destino de ' + stage.name, to));
    }
  };
  const saveButton = el('button', 'Salvar estágios', 'pazo-primary');
  saveButton.type = 'submit';
  form.append(
    rows,
    button('Novo estágio', () => {
      if (draft.length < 30) {
        draft.push({
          id: '',
          name: '',
          kind: 'open',
          color: '#64748b',
          is_default_initial: 0,
          is_system_booking: 0,
        });
        draw();
      }
    }),
    saveButton,
    status,
  );
  draw();
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (saveButton.disabled) return;
    saveButton.disabled = true;
    try {
      await workspaceApi('/api/workspace/crm/stages', 'PUT', {
        revision: existing.revision,
        stages: draft.map((stage) => ({
          ...stage,
          id: stage.id || undefined,
          is_default_initial: Boolean(stage.is_default_initial),
          is_system_booking: Boolean(stage.is_system_booking),
        })),
        target_stage_ids: Object.fromEntries(Object.entries(targets).filter(([, value]) => value)),
      });
      dialog?.close();
      await reload();
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Falha ao salvar.';
    } finally {
      saveButton.disabled = false;
    }
  });
  openDialog('Gerenciar estágios', form);
}

function manageLoss() {
  if (!current) return;
  const form = el('form', undefined, 'space-y-3');
  const notes = el('textarea');
  notes.rows = 6;
  notes.value = current.lost_reasons.join('\n');
  const submit = el('button', 'Salvar motivos', 'pazo-primary');
  submit.type = 'submit';
  const status = el('p', '', 'pazo-field-hint');
  status.setAttribute('role', 'status');
  form.append(field('Um motivo por linha', notes), submit, status);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    try {
      await workspaceApi('/api/workspace/crm/lost-reasons', 'PUT', {
        lost_reasons: notes.value
          .split('\n')
          .map((item) => item.trim())
          .filter(Boolean),
      });
      dialog?.close();
      await reload();
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Falha ao salvar.';
    } finally {
      submit.disabled = false;
    }
  });
  openDialog('Motivos de perda', form);
}

filters?.addEventListener('submit', (event) => {
  event.preventDefault();
  page = 1;
  stagePages = new Map();
  void reload();
});
document.getElementById('crmKanban')?.addEventListener('click', () => {
  mode = 'kanban';
  void reload();
});
document.getElementById('crmList')?.addEventListener('click', () => {
  mode = 'list';
  void reload();
});
document.getElementById('crmManageStages')?.addEventListener('click', manageStages);
document.getElementById('crmManageLoss')?.addEventListener('click', manageLoss);
document.getElementById('crmDialogClose')?.addEventListener('click', () => dialog?.close());
Object.assign(window, { loadCrmView: reload });
