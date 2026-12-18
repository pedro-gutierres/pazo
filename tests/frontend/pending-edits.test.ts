import assert from 'node:assert/strict';
import test from 'node:test';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import {
  clearAllPendingEdits,
  confirmPendingEdits,
  pendingEditPrompt,
  registerPendingEdit,
} from '../../src/client/core/pending-edits';
import { PendingEditDialog } from '../../src/client/core/pending-edit-dialog';
import { WorkspaceSelector } from '../../src/client/core/workspace-selector';
import { preactDom } from '../helpers/preact-dom';

test('Edição pendente protege troca de negócio com Continuar, Descartar, Salvar, erro e clique duplo', async () => {
  const dom = preactDom();
  clearAllPendingEdits();
  try {
    let dirty = true;
    let saveResult = false;
    let discardCalls = 0;
    let saveCalls = 0;

    const unregister = registerPendingEdit({
      id: 'settings-studio-bela',
      screenKey: 'workspace-settings',
      sectionLabel: 'Configurações do negócio',
      workspaceSlug: 'studio-bela',
      workspaceName: () => 'Studio Bela',
      isDirty: () => dirty,
      canSave: () => true,
      save: async () => {
        saveCalls += 1;
        if (saveResult) dirty = false;
        return saveResult;
      },
      discard: () => {
        discardCalls += 1;
        dirty = false;
      },
    });

    const draw = () =>
      act(() => {
        render(h(PendingEditDialog, { prompt: pendingEditPrompt.value }), dom.container);
      });

    // 1) Continuar aqui + clique duplo retorna a mesma promessa sem duplicar diálogo
    const firstAttempt = confirmPendingEdits({ leavingWorkspace: true });
    const duplicateAttempt = confirmPendingEdits({ leavingWorkspace: true });
    draw();
    assert.equal(
      dom.document.getElementById('pendingEditTitle')!.textContent,
      'Sair de Studio Bela sem salvar?',
    );
    assert.match(
      dom.document.getElementById('pendingEditDesc')!.textContent!,
      /Configurações do negócio/,
    );
    await act(async () => {
      dom.document.getElementById('btnPendingEditStay')!.click();
    });
    assert.equal(await firstAttempt, false);
    assert.equal(await duplicateAttempt, false);
    assert.equal(dirty, true);

    // 2) Salvar e sair com erro/conflito mantém a edição aberta e bloqueia saída
    saveResult = false;
    const failedSave = confirmPendingEdits({ leavingWorkspace: true });
    draw();
    await act(async () => {
      dom.document.getElementById('btnPendingEditSave')!.click();
    });
    assert.equal(await failedSave, false);
    assert.equal(saveCalls, 1);
    assert.equal(dirty, true);

    // 3) Salvar e sair com sucesso limpa rascunho e libera saída
    saveResult = true;
    const okSave = confirmPendingEdits({ leavingWorkspace: true });
    draw();
    await act(async () => {
      dom.document.getElementById('btnPendingEditSave')!.click();
    });
    assert.equal(await okSave, true);
    assert.equal(saveCalls, 2);
    assert.equal(dirty, false);

    // 4) Descartar e sair limpa rascunho sem salvar
    dirty = true;
    const discardAttempt = confirmPendingEdits({ leavingWorkspace: true });
    draw();
    await act(async () => {
      dom.document.getElementById('btnPendingEditDiscard')!.click();
    });
    assert.equal(await discardAttempt, true);
    assert.equal(discardCalls, 1);
    assert.equal(dirty, false);

    unregister();
  } finally {
    act(() => {
      render(null, dom.container);
    });
    clearAllPendingEdits();
    dom.cleanup();
  }
});

test('Sair enquanto a ficha ainda salva espera terminar em vez de abrir um aviso travado', async () => {
  clearAllPendingEdits();
  let dirty = true;
  let saving = true;
  registerPendingEdit({
    id: 'ficha',
    screenKey: 'servicos',
    sectionLabel: 'Ficha da oferta',
    workspaceSlug: 'salao',
    isDirty: () => dirty,
    isSaving: () => saving,
    save: async () => false,
    discard: () => {
      dirty = false;
    },
  });
  try {
    const saved = confirmPendingEdits({ leavingWorkspace: true });
    assert.equal(pendingEditPrompt.value, null);
    saving = false;
    dirty = false;
    assert.equal(await saved, true);

    // Se não salvou, a pergunta aparece com os botões livres.
    dirty = true;
    saving = true;
    const failed = confirmPendingEdits({ leavingWorkspace: true });
    saving = false;
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(pendingEditPrompt.value?.saving, false);
    pendingEditPrompt.value!.resolve('stay');
    assert.equal(await failed, false);
  } finally {
    clearAllPendingEdits();
  }
});

test('Seletor de negócios busca a partir de 4, diferencia homônimos e fecha com Escape devolvendo o foco', async () => {
  const dom = preactDom();
  try {
    const workspaces = [
      {
        id: 'w1',
        slug: 'ws_bela01',
        name: 'Studio Bela',
        public_name: 'Studio Bela Centro',
        is_owner: true,
        role: 'owner' as const,
      },
      {
        id: 'w2',
        slug: 'ws_bela02',
        name: 'Studio Bela',
        public_name: 'Studio Bela Jardins',
        is_owner: true,
        role: 'owner' as const,
      },
      {
        id: 'w3',
        slug: 'ws_cursos',
        name: 'Bela Cursos',
        public_name: null,
        is_owner: true,
        role: 'owner' as const,
      },
      {
        id: 'w4',
        slug: 'ws_acai',
        name: 'Açaí da Praça',
        public_name: null,
        is_owner: true,
        role: 'owner' as const,
      },
    ];
    let closed = false;
    const selected: string[] = [];
    render(
      h(WorkspaceSelector, {
        workspaces,
        selected: workspaces[0],
        open: true,
        toggle: () => {},
        select: (slug) => selected.push(slug),
        close: () => {
          closed = true;
        },
      }),
      dom.container,
    );

    const search = dom.document.getElementById('sidebarWorkspaceSearch') as HTMLInputElement;
    assert.ok(search, 'deve exibir busca a partir de 4 negócios');

    // Homônimos exibem nome público e identificador curto estável
    const text = dom.container.textContent!;
    assert.match(text, /Studio Bela Centro/);
    assert.match(text, /#bela01/);
    assert.match(text, /Studio Bela Jardins/);
    assert.match(text, /#bela02/);

    // Item selecionado tem indicação acessível
    const current = dom.container.querySelector('[data-workspace-slug="ws_bela01"]')!;
    assert.equal(current.getAttribute('aria-current'), 'true');
    assert.match(current.textContent!, /Selecionado/);

    // Busca sem acento encontra Açaí
    await act(() => {
      search.value = 'acai';
      search.dispatchEvent(new dom.window.Event('input', { bubbles: true }) as unknown as Event);
    });
    const options = dom.container.querySelectorAll('[data-workspace-slug]');
    assert.equal(options.length, 1);
    assert.equal(options[0]!.getAttribute('data-workspace-slug'), 'ws_acai');

    // Escape fecha e devolve foco ao botão acionador
    await act(() => {
      dom.document.dispatchEvent(
        new dom.window.KeyboardEvent('keydown', {
          key: 'Escape',
          bubbles: true,
        }) as unknown as Event,
      );
    });
    assert.equal(closed, true);
    assert.equal(dom.document.activeElement, dom.document.getElementById('sidebarWorkspaceBtn'));
  } finally {
    act(() => {
      render(null, dom.container);
    });
    dom.cleanup();
  }
});

test('Quem só acompanha um negócio vê o nome dele como título, sem menu que abre', () => {
  const dom = preactDom();
  const only = { id: 'w1', slug: 'ws_a', name: 'Studio Bela', role: 'viewer' as const };
  const selector = (homeHref?: string) =>
    h(WorkspaceSelector, {
      workspaces: [only],
      selected: only,
      open: false,
      toggle: () => {},
      select: () => {},
      homeHref,
    });
  try {
    render(selector(), dom.container);
    assert.equal(dom.container.querySelector('button, a'), null);
    assert.equal(dom.container.textContent, 'Studio Bela');
    render(selector('/u/negocios'), dom.container);
    assert.equal(
      dom.container.querySelector('#sidebarAllBusinesses')!.getAttribute('href'),
      '/u/negocios',
    );
  } finally {
    render(null, dom.container);
    dom.cleanup();
  }
});
