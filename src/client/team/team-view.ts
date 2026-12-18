import type { TeamWorkspaceOption } from '../../account/team-contract';
import type { TeamRole } from '../../shared/types';

export type Access = { role: TeamRole; all_workspaces: boolean; workspace_ids: string[] };
export type InviteDraft = Access & { name: string; email: string };
export type TeamBusiness = Pick<TeamWorkspaceOption, 'id' | 'name'>;

/** Uma linha da lista: quem já entrou ou quem ainda tem o convite aberto. */
export type TeamPerson = {
  id: string;
  kind: 'member' | 'invite';
  name: string;
  email: string;
  role: TeamRole;
  /** Negócios liberados, já resumidos em texto. */
  workspaces: string;
  expired?: boolean;
};

export type InviteDialogState = {
  draft: InviteDraft;
  saving?: boolean;
  error?: string;
  /** Convite pronto: a janela passa a mostrar o link. */
  sent?: { email: string; url: string; emailSent: boolean; copied?: boolean };
};
export type AccessDialogState = {
  id: string;
  name: string;
  email: string;
  access: Access;
  saving?: boolean;
  error?: string;
};
export type AddressDialogState = {
  name: string;
  slug: string;
  /** Endereço em uso, para saber se vai mudar. */
  current: string;
  status?: { text: string; tone: 'neutral' | 'ok' | 'error' };
  saving?: boolean;
  error?: string;
};

export type TeamState = {
  people: TeamPerson[];
  businesses: TeamBusiness[];
  /** Endereço por onde a equipe entra; existe a partir do primeiro convite. */
  address?: string;
  /** Final do endereço, como `.pazo.dev`. */
  suffix: string;
  invite?: InviteDialogState;
  editing?: AccessDialogState;
  changingAddress?: AddressDialogState;
};

export type PersonAction = 'edit' | 'remove' | 'resend' | 'cancel';
export type TeamActions = {
  onCreateBusiness: () => void;
  onInvite: () => void;
  onPerson: (action: PersonAction, id: string) => void;
  onInviteChange: (patch: Partial<InviteDraft>) => void;
  onInviteSubmit: () => void;
  onInviteCopy: () => void;
  onInviteClose: () => void;
  onAccessChange: (access: Access) => void;
  onAccessSubmit: () => void;
  onAccessClose: () => void;
  onAddressCopy: () => void;
  onAddressOpen: () => void;
  onAddressChange: (patch: { name?: string; slug?: string }) => void;
  onAddressSubmit: () => void;
  onAddressClose: () => void;
};
