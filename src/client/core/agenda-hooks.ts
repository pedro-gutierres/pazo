/**
 * Pontos de entrada da Agenda e de Profissionais chamados pelo núcleo (roteador, sessão)
 * e por Catálogo/Configurações sem publicar funções em `window` e sem o núcleo importar as telas.
 */
export type ProfessionalDialogOptions = {
  opener: HTMLElement;
  professionalId?: number;
  onCreated?: (professionalId: number) => Promise<void>;
};

export type ProfessionalsHooks = {
  loadProfessionals: () => Promise<void>;
  openProfessionalsModal: (options: ProfessionalDialogOptions) => void;
  closeProfessionalsModal: (restoreFocus?: boolean) => void;
};

export type AgendaViewHooks = {
  loadAppointments: () => Promise<void>;
  refreshAgenda: () => void;
  refreshServiceOptions: () => void;
  closeAppointmentModal: () => void;
};

let proHooks: Partial<ProfessionalsHooks> = {};
let viewHooks: Partial<AgendaViewHooks> = {};

export function registerProfessionalsHooks(next: ProfessionalsHooks) {
  proHooks = next;
}

export function registerAgendaHooks(next: AgendaViewHooks) {
  viewHooks = next;
}

export const agendaHooks = {
  loadProfessionals: () => Promise.resolve(proHooks.loadProfessionals?.()),
  openProfessionalsModal: (options: ProfessionalDialogOptions) =>
    proHooks.openProfessionalsModal?.(options),
  /** Fecha as janelas da Agenda e da Equipe ao trocar de tela. */
  closeDialogs: () => {
    proHooks.closeProfessionalsModal?.(false);
    viewHooks.closeAppointmentModal?.();
  },
  loadAppointments: () => Promise.resolve(viewHooks.loadAppointments?.()),
  refreshAgenda: () => viewHooks.refreshAgenda?.(),
  refreshServiceOptions: () => viewHooks.refreshServiceOptions?.(),
};
