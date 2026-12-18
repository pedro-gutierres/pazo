import { h } from 'preact';
import { type TeamDetailsResponse, teamRoutes } from '../../account/team-contract';
import { businessCreationPath } from '../../shared/dashboard-navigation';
import type { TeamInviteSummary, TeamMemberSummary } from '../../shared/types';
import { mountScreen } from '../components';
import { callApi } from '../core/api-client';
import { dashboardContext } from '../core/context';
import type { NavigationOptions } from '../core/dashboard-location';
import { showToast } from '../core/feedback';
import { ApiError } from '../core/fetch';
import { registerPendingEdit } from '../core/pending-edits';
import { registerScreen } from '../core/screens';
import { loadSidebarWorkspaces } from '../core/workspaces';
import { dashboardMounts } from '../dashboard/mounts';
import { confirmAction, runConfirmedAction } from '../ui/confirmation-ui';
import { TeamScreen } from './team-screen';
import type {
  Access,
  AccessDialogState,
  AddressDialogState,
  InviteDialogState,
  PersonAction,
  TeamActions,
  TeamPerson,
} from './team-view';

let details: TeamDetailsResponse | null = null;
let originBusinessId: string | undefined;
let invite: InviteDialogState | undefined;
let editing: AccessDialogState | undefined;
let changingAddress: AddressDialogState | undefined;
let slugCheckTimer: ReturnType<typeof setTimeout> | undefined;
const resending = new Set<string>();

const errorText = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message : fallback;

function addressSuffix(): string {
  const host = location.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost'))
    return `.localhost${location.port ? `:${location.port}` : ''}`;
  return `.${details?.baseDomain || 'pazo.dev'}`;
}

function businessLabels(all: boolean, ids: string[]): string {
  if (all) return 'Todos os negócios';
  const names = (details?.workspaces ?? []).filter((w) => ids.includes(w.id)).map((w) => w.name);
  if (!names.length) return 'Nenhum negócio ativo';
  if (names.length <= 2) return names.join(', ');
  return `${names.slice(0, 2).join(', ')} +${names.length - 2}`;
}

const person = (
  kind: TeamPerson['kind'],
  entry: (TeamMemberSummary | TeamInviteSummary) & { expired?: boolean },
): TeamPerson => ({
  id: entry.id,
  kind,
  name: entry.name,
  email: entry.email,
  role: entry.role,
  workspaces: businessLabels(entry.all_workspaces, entry.workspace_ids),
  expired: entry.expired,
});

function draw() {
  const root = dashboardMounts.teamRoot;
  if (!root || !details) return;
  mountScreen(
    root,
    h(TeamScreen, {
      state: {
        people: [
          ...details.members.map((entry) => person('member', entry)),
          ...details.invites.map((entry) => person('invite', entry)),
        ],
        businesses: details.workspaces,
        address: details.portalUrl?.replace(/^https?:\/\//, ''),
        suffix: addressSuffix(),
        invite,
        editing,
        changingAddress,
      },
      actions,
    }),
  );
}

async function loadTeam() {
  try {
    details = await callApi(teamRoutes.details, {
      fallbackError: 'Não foi possível abrir Pessoas e acessos.',
    });
    draw();
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      window.location.href = '/login';
      return;
    }
    if (error instanceof ApiError && error.status === 403) {
      showToast('Só quem criou a conta pode convidar pessoas.', 'amber');
      return;
    }
    showToast(errorText(error, 'Não foi possível abrir Pessoas e acessos.'), 'rose');
  }
}

async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** Confere a escolha e devolve o corpo do pedido; sem negócio nenhum, devolve `null`. */
function accessBody({ role, all_workspaces, workspace_ids }: Access) {
  if (!all_workspaces && !workspace_ids.length) return null;
  return { role, all_workspaces, workspace_ids: all_workspaces ? [] : workspace_ids };
}
const CHOOSE_BUSINESS = 'Escolha pelo menos um negócio.';

const confirmAll = (who: string, action: string) =>
  confirmAction({
    title: 'Liberar todos os seus negócios?',
    message: `${who} vai ver todos os negócios de agora e os que você criar depois.`,
    action,
  });

// Convidar

function openInvite() {
  const businesses = details?.workspaces ?? [];
  const origin = businesses.find((business) => business.id === originBusinessId);
  const chosen = origin ?? (businesses.length === 1 ? businesses[0] : undefined);
  invite = {
    draft: {
      name: '',
      email: '',
      role: 'viewer',
      all_workspaces: false,
      workspace_ids: chosen ? [chosen.id] : [],
    },
  };
  draw();
}

const inviteTyped = () =>
  Boolean(invite && !invite.sent && (invite.draft.name.trim() || invite.draft.email.trim()));

async function submitInvite() {
  const current = invite;
  if (!current || current.saving || current.sent) return;
  const { draft } = current;
  const body = accessBody(draft);
  if (!body) {
    invite = { ...current, error: CHOOSE_BUSINESS };
    draw();
    return;
  }
  invite = { ...current, saving: true, error: undefined };
  draw();
  const name = draft.name.trim();
  const email = draft.email.trim().toLowerCase();
  if (body.all_workspaces && !(await confirmAll(name, 'Enviar convite'))) {
    invite = { draft };
    draw();
    return;
  }
  try {
    const data = await callApi(teamRoutes.createInvite, {
      body: { name, email, ...body },
      fallbackError: 'Não foi possível enviar o convite.',
    });
    invite = { draft, sent: { email, url: data.inviteUrl, emailSent: data.emailSent } };
    draw();
    await loadTeam();
    void loadSidebarWorkspaces();
  } catch (error) {
    invite = { draft, error: errorText(error, 'Não foi possível enviar o convite.') };
    draw();
  }
}

async function closeInvite() {
  if (!invite || invite.saving) return;
  if (
    inviteTyped() &&
    !(await confirmAction({
      title: 'Sair sem enviar o convite?',
      action: 'Sair',
      cancel: 'Continuar',
    }))
  )
    return;
  invite = undefined;
  draw();
}

async function copyInvite() {
  const current = invite;
  if (!current?.sent) return;
  if (!(await copy(current.sent.url)) || invite !== current) return;
  invite = { ...current, sent: { ...current.sent, copied: true } };
  draw();
}

// Pessoas e convites da lista

async function resendInvite(inviteId: string) {
  if (resending.has(inviteId)) return;
  resending.add(inviteId);
  try {
    const data = await callApi(teamRoutes.resendInvite, {
      params: { inviteId },
      fallbackError: 'Não foi possível reenviar o convite.',
    });
    const { name, email, role, all_workspaces, workspace_ids } = data.invite;
    invite = {
      draft: { name, email, role, all_workspaces, workspace_ids },
      sent: { email, url: data.inviteUrl, emailSent: data.emailSent },
    };
    draw();
    await loadTeam();
  } catch (error) {
    showToast(errorText(error, 'Não foi possível reenviar o convite.'), 'rose');
  } finally {
    resending.delete(inviteId);
  }
}

const cancelInvite = (inviteId: string) =>
  runConfirmedAction(
    {
      title: 'Cancelar convite?',
      message: 'O link que você enviou para de funcionar.',
      action: 'Cancelar convite',
      cancel: 'Manter',
      danger: true,
    },
    async () => {
      try {
        await callApi(teamRoutes.cancelInvite, {
          params: { inviteId },
          fallbackError: 'Não foi possível cancelar o convite.',
        });
        showToast('Convite cancelado.');
        await loadTeam();
        void loadSidebarWorkspaces();
      } catch (error) {
        showToast(errorText(error, 'Não foi possível cancelar o convite.'), 'rose');
      }
    },
  );

const removePerson = (member: TeamMemberSummary) =>
  runConfirmedAction(
    {
      title: `Remover ${member.name || member.email}?`,
      message: 'A pessoa sai do Pazo na hora.',
      action: 'Remover',
      danger: true,
    },
    async () => {
      try {
        await callApi(teamRoutes.revokeMember, {
          params: { memberId: member.id },
          fallbackError: 'Não foi possível remover a pessoa.',
        });
        showToast('Pessoa removida.');
        await loadTeam();
        void loadSidebarWorkspaces();
      } catch (error) {
        showToast(errorText(error, 'Não foi possível remover a pessoa.'), 'rose');
      }
    },
  );

function handlePerson(action: PersonAction, id: string) {
  if (action === 'resend') return void resendInvite(id);
  if (action === 'cancel') return void cancelInvite(id);
  const member = details?.members.find((entry) => entry.id === id);
  if (!member) return;
  if (action === 'remove') return void removePerson(member);
  const { name, email, role, all_workspaces, workspace_ids } = member;
  editing = { id, name, email, access: { role, all_workspaces, workspace_ids } };
  draw();
}

async function submitAccess() {
  const current = editing;
  if (!current || current.saving) return;
  // Negócio arquivado continua na lista da pessoa, mas o servidor só aceita os ativos.
  const active = new Set(details?.workspaces.map((business) => business.id));
  const body = accessBody({
    ...current.access,
    workspace_ids: current.access.workspace_ids.filter((id) => active.has(id)),
  });
  if (!body) {
    editing = { ...current, error: CHOOSE_BUSINESS };
    draw();
    return;
  }
  editing = { ...current, saving: true, error: undefined };
  draw();
  const before = details?.members.find((entry) => entry.id === current.id);
  if (
    body.all_workspaces &&
    !before?.all_workspaces &&
    !(await confirmAll(current.name || 'Esta pessoa', 'Liberar todos'))
  ) {
    editing = { ...current, error: undefined };
    draw();
    return;
  }
  try {
    await callApi(teamRoutes.updateMember, {
      params: { memberId: current.id },
      body,
      fallbackError: 'Não foi possível mudar o acesso.',
    });
    editing = undefined;
    draw();
    showToast('Acesso atualizado.');
    await loadTeam();
  } catch (error) {
    editing = { ...current, error: errorText(error, 'Não foi possível mudar o acesso.') };
    draw();
  }
}

// Endereço da equipe

function openAddress() {
  const team = details?.team;
  if (!team) return;
  changingAddress = { name: team.name, slug: team.slug, current: team.slug };
  draw();
}

function setSlugStatus(slug: string, status: AddressDialogState['status']) {
  // A resposta pode chegar depois de a pessoa digitar outro endereço ou fechar a janela.
  if (changingAddress?.slug !== slug) return;
  changingAddress = { ...changingAddress, status };
  draw();
}

function changeAddress(patch: { name?: string; slug?: string }) {
  if (!changingAddress) return;
  if (patch.slug === undefined) {
    changingAddress = { ...changingAddress, ...patch, error: undefined };
    draw();
    return;
  }
  const slug = patch.slug.toLowerCase().replace(/[^a-z0-9-]/g, '');
  clearTimeout(slugCheckTimer);
  const check = slug.length >= 3 && slug !== changingAddress.current;
  changingAddress = {
    ...changingAddress,
    slug,
    error: undefined,
    status: check ? { text: 'Vendo se está livre…', tone: 'neutral' } : undefined,
  };
  draw();
  if (!check) return;
  slugCheckTimer = setTimeout(async () => {
    try {
      const data = await callApi(teamRoutes.checkSlug, { query: { slug } });
      setSlugStatus(
        slug,
        data.available
          ? { text: 'Este endereço está livre.', tone: 'ok' }
          : { text: data.error || 'Este endereço não está livre.', tone: 'error' },
      );
    } catch {
      setSlugStatus(slug, { text: 'Não deu para ver agora se está livre.', tone: 'neutral' });
    }
  }, 260);
}

async function submitAddress() {
  const current = changingAddress;
  if (!current || current.saving) return;
  const { slug } = current;
  clearTimeout(slugCheckTimer);
  changingAddress = { ...current, saving: true, error: undefined };
  draw();
  try {
    await callApi(teamRoutes.savePortal, {
      body: { name: current.name.trim(), slug, confirmSlugChange: slug !== current.current },
      fallbackError: 'Não foi possível salvar o endereço.',
    });
    changingAddress = undefined;
    draw();
    showToast('Endereço atualizado.');
    await loadTeam();
  } catch (error) {
    changingAddress = {
      ...current,
      error: errorText(error, 'Não foi possível salvar o endereço.'),
    };
    draw();
  }
}

const actions: TeamActions = {
  onCreateBusiness: () => window.location.assign(businessCreationPath(dashboardContext.userSlug)),
  onInvite: openInvite,
  onPerson: handlePerson,
  onInviteChange: (patch) => {
    if (!invite || invite.saving) return;
    invite = { ...invite, draft: { ...invite.draft, ...patch }, error: undefined };
    draw();
  },
  onInviteSubmit: () => void submitInvite(),
  onInviteCopy: () => void copyInvite(),
  onInviteClose: () => void closeInvite(),
  onAccessChange: (access) => {
    if (!editing || editing.saving) return;
    editing = { ...editing, access, error: undefined };
    draw();
  },
  onAccessSubmit: () => void submitAccess(),
  onAccessClose: () => {
    if (editing?.saving) return;
    editing = undefined;
    draw();
  },
  onAddressCopy: () => {
    void copy(details?.portalUrl ?? '').then((done) =>
      done
        ? showToast('Endereço copiado.')
        : showToast('Não deu para copiar. Selecione o endereço na tela.', 'amber'),
    );
  },
  onAddressOpen: openAddress,
  onAddressChange: changeAddress,
  onAddressSubmit: () => void submitAddress(),
  onAddressClose: () => {
    if (changingAddress?.saving) return;
    clearTimeout(slugCheckTimer);
    changingAddress = undefined;
    draw();
  },
};

registerPendingEdit({
  id: 'team-invite',
  screenKey: 'acessos',
  sectionLabel: 'Convite',
  workspaceSlug: dashboardContext.workspaceSlug || '',
  isDirty: inviteTyped,
  isSaving: () => Boolean(invite?.saving),
  canSave: () => false,
  save: async () => false,
  discard: () => {
    invite = undefined;
    draw();
  },
  guardTabChange: true,
});

registerScreen('acessos', (options?: unknown) => {
  originBusinessId = (options as NavigationOptions | undefined)?.businessId;
  return loadTeam();
});
