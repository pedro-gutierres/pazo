import { dashboardMounts } from '../dashboard/mounts';
import { h } from 'preact';
import type { AppointmentConflictResponse } from '../../agenda/agenda-contract';
import { mountScreen } from '../components';
import { runConfirmedAction } from '../ui/confirmation-ui';
import { agendaHooks } from '../core/agenda-hooks';
import { showToast } from '../core/feedback';
import { apiFetch, apiJson } from '../core/fetch';
import { openConversation } from '../core/router';
import { appointments, currentAccess, currentUser, professionals } from '../core/state';
import { isSoloWorkspace } from '../core/workspace-permissions';
import { formError, showFieldErrors } from '../ui/form-ui';
import { applyCommercialLocks } from '../onboarding/onboarding-page';
import type { ClientAppointment } from '../core/client-types';
import {
  agendaServices,
  appointmentLabel,
  eligibleProfessionalsForService,
  formatScheduleDateTime,
  getServiceDuration,
} from './agenda-state';
import { goToChatWithContact } from './appointment-actions';
import { AppointmentDetailsModal, type AppointmentDetailsState } from './appointment-details-modal';
import {
  AppointmentModal,
  type NewAppointmentModalState,
  type NewAppointmentSubmitPayload,
} from './appointment-modal';

export type AgendaModalsDeps = {
  getSelectedDate: () => string;
  loadAppointments: () => Promise<void>;
};

function detailsStatus(app: ClientAppointment | undefined) {
  return app?.status || 'scheduled';
}

function pickProfessionalForService(serviceId: string, preferred: string): string {
  const eligible = eligibleProfessionalsForService(serviceId, '', professionals.value);
  if (preferred && eligible.some((p) => String(p.id) === preferred)) return preferred;
  const first = eligible[0];
  if (isSoloWorkspace() && first) return String(first.id);
  return '';
}

export function createAgendaModalsController(deps: AgendaModalsDeps) {
  let newModalSeq = 0;
  let slotCheckSeq = 0;
  let slotCheckKey = '';
  let appointmentConversationId: string | undefined;

  const newModal: Omit<
    NewAppointmentModalState,
    'canManage' | 'solo' | 'services' | 'professionals'
  > = {
    open: false,
    seq: 0,
    saving: false,
    fromInstagram: false,
    contactName: '',
    contactPhone: '',
    serviceId: '',
    professionalId: '',
    date: '',
    hour: '09',
    minute: '00',
    status: 'scheduled',
    notes: '',
    slotCheck: { state: 'idle' },
  };

  const detailsModal: Omit<AppointmentDetailsState, 'solo' | 'professionals' | 'services'> = {
    open: false,
    saving: false,
    appointmentId: null,
    contactName: '-',
    contactPhone: '-',
    serviceName: '-',
    duration: '-',
    scheduledAt: '-',
    confirmed: false,
    confirmedByAi: false,
    serviceId: '',
    professionalId: '',
    status: 'scheduled',
    notes: '',
  };

  function resetSlotCheck() {
    slotCheckKey = '';
    slotCheckSeq += 1;
    newModal.slotCheck = { state: 'idle' };
  }

  /** Consulta o servidor para saber se o horário escolhido está livre na agenda inteira. */
  function refreshSlotCheck(force = false) {
    if (!newModal.open) {
      resetSlotCheck();
      return;
    }
    const durStr = getServiceDuration(newModal.serviceId, agendaServices.value);
    const profId = newModal.professionalId ? Number(newModal.professionalId) : null;
    if (!durStr || !profId || !newModal.date) {
      resetSlotCheck();
      return;
    }
    const time = `${newModal.hour}:${newModal.minute}`;
    const key = `${newModal.date}|${time}|${newModal.serviceId}|${profId}`;
    if (!force && key === slotCheckKey) return;
    slotCheckKey = key;
    const reqSeq = ++slotCheckSeq;
    const tenantId = currentUser.value?.tenantId;
    newModal.slotCheck = { state: 'checking' };
    drawModals();

    const params = new URLSearchParams({
      date: newModal.date,
      time,
      serviceId: newModal.serviceId,
      professionalId: String(profId),
    });
    void (async () => {
      try {
        const data = await apiJson<AppointmentConflictResponse>(
          `/api/appointments/conflict?${params.toString()}`,
        );
        if (reqSeq !== slotCheckSeq || !newModal.open || tenantId !== currentUser.value?.tenantId)
          return;
        newModal.slotCheck = data.conflict
          ? {
              state: 'conflict',
              reason: data.reason,
              contactName: data.contactName,
              startStr: data.startStr,
              endStr: data.endStr,
            }
          : { state: 'available' };
        drawModals();
      } catch {
        if (reqSeq !== slotCheckSeq || !newModal.open) return;
        newModal.slotCheck = {
          state: 'error',
          message:
            'Não foi possível verificar disponibilidade agora. O horário será conferido ao salvar.',
        };
        drawModals();
      }
    })();
  }

  function drawModals() {
    const root = dashboardMounts.agendaModalsRoot;
    if (!root) return;
    const solo = isSoloWorkspace();
    const canManage = currentUser.value?.canManageWorkspace === true;
    mountScreen(
      root,
      h('div', { class: 'contents' }, [
        h(AppointmentModal, {
          state: {
            ...newModal,
            canManage,
            solo,
            services: agendaServices.value,
            professionals: professionals.value,
          },
          actions: {
            onClose: () => closeAppointmentModal(),
            onChange: (patch) => {
              Object.assign(newModal, patch);
              drawModals();
              if (
                'date' in patch ||
                'hour' in patch ||
                'minute' in patch ||
                'professionalId' in patch ||
                'serviceId' in patch
              ) {
                refreshSlotCheck();
              }
            },
            onServiceChange: (serviceId) => {
              newModal.serviceId = serviceId;
              newModal.professionalId = pickProfessionalForService(
                serviceId,
                newModal.professionalId,
              );
              drawModals();
              refreshSlotCheck();
            },
            onSubmit: (payload) => void handleSaveAppointment(payload),
          },
        }),
        h(AppointmentDetailsModal, {
          state: {
            ...detailsModal,
            solo,
            professionals: professionals.value,
            services: agendaServices.value,
          },
          actions: {
            onClose: () => closeAppointmentDetailsModal(),
            onChange: (patch) => {
              Object.assign(detailsModal, patch);
              drawModals();
            },
            onOpenChat: () => handleDetailOpenChat(),
            onSave: (container) => void handleSaveAppointmentDetails(container),
            onDelete: (container) => void handleDeleteDetailAppointment(container),
          },
        }),
      ]),
    );
  }

  function openAppointmentModal(
    defaultService = '',
    defaultDate = '',
    defaultTime = '09:00',
    conversationId?: string,
    channel?: 'instagram',
  ) {
    if (currentAccess.value?.modules?.agenda === false) {
      showToast('A Agenda está desativada.', 'amber');
      return;
    }
    appointmentConversationId = conversationId;
    let defaultHour = '09';
    let defaultMinute = '00';
    if (defaultTime?.includes(':')) {
      const parts = defaultTime.split(':');
      defaultHour = (parts[0] || '09').padStart(2, '0');
      const m = Number.parseInt(parts[1] || '0', 10);
      const snappedM = Math.min(50, Math.floor(m / 10) * 10);
      defaultMinute = String(snappedM).padStart(2, '0');
    }
    const services = agendaServices.value;
    const serviceId = services.some((item) => item.id === defaultService) ? defaultService : '';
    Object.assign(newModal, {
      open: true,
      seq: ++newModalSeq,
      senders: undefined,
      channelAccountId: undefined,
      saving: false,
      fromInstagram: Boolean(conversationId && channel === 'instagram'),
      contactName: '',
      contactPhone: '',
      serviceId,
      professionalId: pickProfessionalForService(serviceId, ''),
      date: defaultDate || deps.getSelectedDate() || new Date().toISOString().slice(0, 10),
      hour: defaultHour,
      minute: defaultMinute,
      status: 'scheduled',
      notes: '',
      slotCheck: { state: 'idle' },
    });
    drawModals();
    refreshSlotCheck(true);
    if (!conversationId && currentAccess.value?.channels.whatsapp.connected) {
      const seq = newModal.seq;
      void apiJson<{ connections: { id: number; label: string; status: string }[] }>(
        '/api/connections?channel=whatsapp',
      )
        .then(({ connections }) => {
          if (!newModal.open || newModal.seq !== seq) return;
          newModal.senders = connections.filter((c) => c.status === 'connected');
          if (newModal.senders.length === 1) newModal.channelAccountId = newModal.senders[0]?.id;
          drawModals();
        })
        .catch(() => {
          if (newModal.open && newModal.seq === seq)
            showToast(
              'Não consegui conferir os números. Reabra o horário para tentar de novo.',
              'amber',
            );
        });
    }
    if (conversationId) {
      void agendaHooks.loadProfessionals();
      void deps.loadAppointments();
    }
  }

  function closeAppointmentModal() {
    appointmentConversationId = undefined;
    newModal.open = false;
    resetSlotCheck();
    drawModals();
  }

  async function handleSaveAppointment(payload: NewAppointmentSubmitPayload) {
    const contactName = newModal.contactName.trim();
    const contactPhone = newModal.contactPhone.trim();
    const serviceId = newModal.serviceId;
    const soloActiveProf = isSoloWorkspace()
      ? professionals.value.find((p) => Boolean(p.active))
      : null;
    const professionalId = newModal.professionalId
      ? Number(newModal.professionalId)
      : soloActiveProf
        ? Number(soloActiveProf.id)
        : null;
    const dateVal = newModal.date;

    const issues = [
      { field: payload.nameInput, missing: !contactName, message: 'Informe o nome do contato.' },
      {
        field: payload.phoneInput,
        missing: !newModal.fromInstagram && !contactPhone,
        message: 'Informe o telefone do contato.',
      },
      { field: payload.serviceSelect, missing: !serviceId, message: 'Selecione o serviço.' },
      {
        field: payload.professionalSelect,
        missing: !professionalId,
        message: 'Selecione o profissional.',
      },
      { field: payload.dateInput, missing: !dateVal, message: 'Selecione a data do atendimento.' },
    ]
      .filter((issue) => issue.missing)
      .map(({ field, message }) => ({ field, message, resolved: () => !!field.value.trim() }));
    if (!showFieldErrors(issues)) return;
    formError(payload.form);

    const scheduledAt = `${dateVal} ${newModal.hour}:${newModal.minute}`;
    newModal.saving = true;
    drawModals();

    try {
      const res = await apiFetch('/api/appointments', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          contactName,
          contactPhone,
          serviceId,
          scheduledAt,
          status: newModal.status,
          notes: newModal.notes.trim(),
          professionalId,
          conversationId: appointmentConversationId,
          channelAccountId: newModal.channelAccountId,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        formError(payload.form, data.error || 'Erro ao salvar agendamento na grade.');
        return;
      }
      closeAppointmentModal();
      await deps.loadAppointments();
      showToast('Agendamento salvo com sucesso!', 'emerald');
    } catch {
      formError(payload.form, 'Erro de comunicação ao salvar agendamento.');
    } finally {
      newModal.saving = false;
      drawModals();
    }
  }

  function openAppointmentDetailsModal(id: number) {
    const app = appointments.value.find((a) => a.id === id);
    if (!app) return;
    const dur = app.duration || getServiceDuration(app.service_id ?? undefined);
    Object.assign(detailsModal, {
      open: true,
      saving: false,
      appointmentId: id,
      contactName: app.contact_name || '-',
      contactPhone: app.contact_phone || '-',
      serviceName: appointmentLabel(app, 'Atendimento'),
      duration: dur ? `${dur} estimada` : 'Tempo padrão',
      scheduledAt: formatScheduleDateTime(app.scheduled_at),
      confirmed: app.status === 'confirmed',
      confirmedByAi: app.confirmed_by === 'ai',
      serviceId: app.service_id || '',
      professionalId: app.professional_id ? String(app.professional_id) : '',
      status: detailsStatus(app),
      notes: app.notes || '',
    });
    drawModals();
    if (typeof applyCommercialLocks === 'function') applyCommercialLocks();
  }

  function closeAppointmentDetailsModal() {
    detailsModal.open = false;
    detailsModal.appointmentId = null;
    drawModals();
  }

  function openAppointmentConversation(id: number) {
    const app = appointments.value.find((a) => a.id === id);
    if (!app) return;
    if (
      app.origin_conversation_id &&
      (app.origin_channel === 'instagram' || app.origin_channel === 'whatsapp')
    ) {
      void openConversation(app.origin_conversation_id, app.origin_channel);
    } else if (app.contact_phone) {
      void goToChatWithContact(app.contact_phone);
    }
  }

  function handleDetailOpenChat() {
    const id = detailsModal.appointmentId;
    const app = id ? appointments.value.find((a) => a.id === id) : undefined;
    if (!app || (!app.contact_phone && !app.origin_conversation_id)) return;
    closeAppointmentDetailsModal();
    openAppointmentConversation(app.id);
  }

  async function handleSaveAppointmentDetails(container: HTMLElement | null) {
    const id = detailsModal.appointmentId;
    if (!id) return;
    const professionalId = detailsModal.professionalId ? Number(detailsModal.professionalId) : null;
    if (container) formError(container);
    detailsModal.saving = true;
    drawModals();

    try {
      const existing = appointments.value.find((a) => a.id === id);
      const res = await apiFetch('/api/appointments', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          id,
          status: detailsModal.status === detailsStatus(existing) ? undefined : detailsModal.status,
          notes: detailsModal.notes.trim(),
          professionalId:
            professionalId === Number(existing?.professional_id) ? undefined : professionalId,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Falha ao salvar');
      await deps.loadAppointments();
      closeAppointmentDetailsModal();
      showToast('Alterações salvas com sucesso!', 'emerald');
    } catch (err) {
      if (container) {
        formError(
          container,
          err instanceof Error ? err.message : 'Erro ao salvar alterações da consulta.',
        );
      }
    } finally {
      detailsModal.saving = false;
      drawModals();
    }
  }

  async function handleDeleteDetailAppointment(container: HTMLElement | null) {
    const id = detailsModal.appointmentId;
    if (!id) return;
    await runConfirmedAction(
      {
        title: 'Excluir consulta?',
        action: 'Excluir consulta',
        danger: true,
      },
      async () => {
        try {
          const response = await apiFetch(`/api/appointments?id=${id}`, { method: 'DELETE' });
          if (!response.ok) throw new Error();
          await deps.loadAppointments();
          if (detailsModal.appointmentId === id) closeAppointmentDetailsModal();
          showToast('Consulta excluída com sucesso!', 'emerald');
        } catch {
          if (container) formError(container, 'Não foi possível excluir a consulta.');
        }
      },
    );
  }

  function refreshServiceOptions() {
    if (!newModal.open) return;
    if (!agendaServices.value.some((item) => item.id === newModal.serviceId)) {
      newModal.serviceId = '';
    }
    newModal.professionalId = pickProfessionalForService(
      newModal.serviceId,
      newModal.professionalId,
    );
    drawModals();
    refreshSlotCheck();
  }

  function closeAppointmentModalIfOpen() {
    if (newModal.open) closeAppointmentModal();
  }

  return {
    drawModals,
    openAppointmentModal,
    closeAppointmentModalIfOpen,
    openAppointmentDetailsModal,
    openAppointmentConversation,
    refreshServiceOptions,
  };
}
