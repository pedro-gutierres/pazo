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
import {
  defaultWorkspaceTab,
  resolveWorkspaceDestination,
} from '../../src/shared/dashboard-navigation';
import { preactDom } from '../helpers/preact-dom';

test('T01: função pura de destino resolve Início para gestão, Conversas para membro e entrada segura para aba incompatível', () => {
  assert.equal(defaultWorkspaceTab(true), 'inicio');
  assert.equal(defaultWorkspaceTab(false), 'conversas');

  // Entrada genérica (ex.: troca pelo seletor sem destino explícito)
  assert.equal(resolveWorkspaceDestination({ canManage: true }), 'inicio');
  assert.equal(resolveWorkspaceDestination({ canManage: false }), 'conversas');

  // Atalho explícito autorizado preserva aba/seção
  const allowed = new Set(['inicio', 'conexoes', 'conversas', 'servicos']);
  assert.equal(
    resolveWorkspaceDestination({
      canManage: true,
      requestedTab: '#conexoes/instagram',
      allowedTabs: allowed,
    }),
    'conexoes/instagram',
  );

  // Aba incompatível ou sem permissão cai na entrada segura do papel
  assert.equal(
    resolveWorkspaceDestination({
      canManage: true,
      requestedTab: '#pedidos',
      allowedTabs: allowed,
    }),
    'inicio',
  );
  assert.equal(
    resolveWorkspaceDestination({
      canManage: false,
      requestedTab: '#workspace-settings',
      allowedTabs: new Set(['conversas']),
    }),
    'conversas',
  );
});

test('T02: edição pendente protege troca de negócio com Continuar, Descartar, Salvar, erro e clique duplo', async () => {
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

test('T02/T04: seletor de negócios busca a partir de 4, diferencia homônimos e fecha com Escape devolvendo o foco', async () => {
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
