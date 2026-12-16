import assert from 'node:assert/strict';
import test from 'node:test';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { preactDom } from '../helpers/preact-dom';
import {
  AttendanceProfilesBar,
  ProfileOverridesEditor,
} from '../../src/client/attendance/attendance-profiles-panel';
import type { AttendanceProfileSummary } from '../../src/attendance/profiles/attendance-profile-contract';
import type { AttendanceProfilesState } from '../../src/client/attendance/attendance-profiles-state';

const profileA: AttendanceProfileSummary = {
  id: 'default',
  name: 'Formação',
  isDefault: true,
  revision: 2,
  overrides: {},
  validOfferIds: ['A', 'B'],
  allowCatalogActions: false,
  ruleId: null,
  ready: true,
  boundAccounts: [
    {
      channelAccountId: 1101,
      channel: 'whatsapp',
      label: '+55 11 90000-1101',
      aiEnabled: true,
      status: 'connected',
      connectionVersion: 1,
      aiVersion: 1,
      bindingRevision: 1,
    },
  ],
  reach: { connectedCount: 1, enabledCount: 1 },
};

const profileB: AttendanceProfileSummary = {
  id: 'att_adv',
  name: 'Avançado',
  isDefault: false,
  revision: 1,
  overrides: { tone: 'tecnico', response_delay_seconds: 0 },
  validOfferIds: ['B', 'C', 'D'],
  allowCatalogActions: false,
  ruleId: null,
  ready: true,
  boundAccounts: [],
  reach: { connectedCount: 0, enabledCount: 0 },
};

test('AttendanceProfilesBar oculta seletor com um perfil, permite criar cópia, renomear e arquivar desvinculado', async () => {
  const { window, document, container, cleanup } = preactDom();
  try {
    const created: Array<{ name: string; copyFromId?: string }> = [];
    const selected: string[] = [];
    const archived: string[] = [];

    // 1. Um perfil: oculta <select>, oferece "Criar outro atendimento"
    const singleState: AttendanceProfilesState = {
      loaded: true,
      busy: false,
      canCreateExtra: true,
      activeId: 'default',
      profiles: [profileA],
      error: '',
    };
    render(
      h(AttendanceProfilesBar, {
        state: singleState,
        onSelect: (id) => selected.push(id),
        onCreate: (input) => {
          created.push(input);
          return Promise.resolve(true);
        },
        onRename: () => Promise.resolve(true),
        onArchive: (id) => {
          archived.push(id);
          return Promise.resolve(true);
        },
      }),
      container,
    );
    assert.equal(document.getElementById('attendanceProfileSelect'), null);
    await act(async () => {
      document.getElementById('btnCreateProfile')!.click();
    });

    const nameInput = document.getElementById('createProfileName') as HTMLInputElement;
    await act(async () => {
      nameInput.value = 'Avançado';
      nameInput.dispatchEvent(new window.Event('input', { bubbles: true }));
    });
    await act(async () => {
      document
        .getElementById('createProfileForm')!
        .dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    });
    assert.deepEqual(created, [{ name: 'Avançado', copyFromId: 'default' }]);

    // 2. Pedidos/Orçamentos (canCreateExtra=false, 1 perfil): barra inteira oculta
    render(
      h(AttendanceProfilesBar, {
        state: { ...singleState, canCreateExtra: false },
        onSelect: () => {},
        onCreate: () => {},
        onRename: () => {},
        onArchive: () => {},
      }),
      container,
    );
    assert.equal(document.getElementById('attendanceProfilesBar'), null);

    // 3. Múltiplos perfis: seletor visível, trocar e arquivar perfil desvinculado
    render(
      h(AttendanceProfilesBar, {
        state: {
          loaded: true,
          busy: false,
          canCreateExtra: true,
          activeId: 'att_adv',
          profiles: [profileA, profileB],
          error: '',
        },
        onSelect: (id) => selected.push(id),
        onCreate: () => {},
        onRename: () => {},
        onArchive: (id) => {
          archived.push(id);
        },
      }),
      container,
    );
    const select = document.getElementById('attendanceProfileSelect') as HTMLSelectElement;
    assert.ok(select);
    select.value = 'default';
    select.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.deepEqual(selected, ['default']);

    document.getElementById('btnArchiveProfile')!.click();
    assert.deepEqual(archived, ['att_adv']);
  } finally {
    await cleanup();
  }
});

test('ProfileOverridesEditor preserva zero explícito e limpa exceção ao voltar ao padrão', async () => {
  const { window, document, container, cleanup } = preactDom();
  try {
    const saved: Array<{ id: string; overrides: Record<string, unknown> }> = [];
    render(
      h(ProfileOverridesEditor, {
        profile: profileB,
        busy: false,
        onSave: (id, overrides) => {
          saved.push({ id, overrides });
        },
      }),
      container,
    );

    const delayInput = document.getElementById('profileOverrideDelay') as HTMLInputElement;
    assert.equal(delayInput.value, '0');
    document.getElementById('saveProfileOverrides')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.deepEqual(saved[0], {
      id: 'att_adv',
      overrides: {
        tone: 'tecnico',
        response_delay_seconds: 0,
        custom_instructions: null,
      },
    });

    // Voltar ao padrão no tom envia tone: null
    document.querySelector<HTMLButtonElement>('[data-override-reset="tone"]')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.deepEqual(saved[1], {
      id: 'att_adv',
      overrides: { tone: null },
    });
  } finally {
    await cleanup();
  }
});
