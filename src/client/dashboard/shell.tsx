import { toast } from '../core/feedback';
import { dashboardRefs } from './mounts';
import { pz } from '../../shared/pz-classes';
import { verticalUsesChannelRules } from '../../shared/vertical-contract';
import { cx } from '../components/cx';
import { PazoIcon } from '../components/pazo-icon';
import { ImageLightbox, lightboxPhoto } from '../chat/image-lightbox';
import { PendingEditDialog, pendingEditPrompt } from '../core/pending-edit-dialog';
import { mountScreen } from '../components/mount';
import { dashboardContext } from '../core/context';
import { effect } from '@preact/signals';
import { currentAccess, sidebarPage, sidebarVisibility } from '../core/state';
import { OverviewView } from './overview-view';

function DashboardShell({
  view,
  photo,
  notification,
  pendingPrompt,
  canManage,
  isConsultive,
}: {
  view: string;
  photo: typeof lightboxPhoto.value;
  notification: typeof toast.value;
  pendingPrompt: typeof pendingEditPrompt.value;
  canManage: boolean;
  isConsultive: boolean;
}) {
  const hidden = (section: string) => (view === section ? '' : 'hidden ');
  const offers = JSON.stringify(dashboardContext.billingOffers ?? []);
  return (
    <>
      <div id="sidebarRoot" ref={dashboardRefs.sidebarRoot} class="contents"></div>
      <div class="pz-dashboard-layout">
        <main class="pz-dashboard-content">
          <div
            id="dashboardHeaderRoot"
            ref={dashboardRefs.dashboardHeaderRoot}
            class="contents"
          ></div>
          <section
            id="viewAccount"
            data-dashboard-view
            class={`${hidden('viewAccount')}flex-1 overflow-y-auto`}
          >
            <div
              id="accountSettingsRoot"
              ref={dashboardRefs.accountSettingsRoot}
              class="pz-view-content pz-root font-pz text-pz-ink mx-auto flex max-w-5xl flex-col gap-4"
            ></div>
          </section>
          <section
            id="viewTeam"
            data-dashboard-view
            class={`${hidden('viewTeam')}flex-1 overflow-y-auto`}
            aria-labelledby="dashboardPageHeader"
          >
            <div
              id="teamRoot"
              ref={dashboardRefs.teamRoot}
              class="pz-view-content pz-root font-pz text-pz-ink mx-auto flex max-w-5xl flex-col gap-4"
            ></div>
          </section>
          <section
            id="viewPlan"
            data-dashboard-view
            class={`${hidden('viewPlan')}flex-1 overflow-y-auto relative`}
          >
            <div
              id="billingRoot"
              ref={dashboardRefs.billingRoot}
              data-offers={offers}
              class="pz-view-content pz-root font-pz text-pz-ink mx-auto flex max-w-6xl flex-col gap-4"
            ></div>
          </section>
          <section
            id="viewChat"
            data-dashboard-view
            class={`${hidden('viewChat')}flex-1 flex overflow-hidden relative w-full`}
          >
            <label for="conversationChannel" class="sr-only">
              Canal
            </label>
            <select
              id="conversationChannel"
              ref={dashboardRefs.conversationChannel}
              data-native
              hidden
            >
              <option value="whatsapp">WhatsApp</option>
              <option value="instagram">Instagram</option>
            </select>
            <div
              id="chatRoot"
              ref={dashboardRefs.chatRoot}
              class="pz-view-content pz-root font-pz text-pz-ink flex-1 flex overflow-hidden w-full"
            ></div>
          </section>
          <section
            id="viewAgenda"
            data-dashboard-view
            class={`${hidden('viewAgenda')}flex-1 overflow-y-auto relative`}
          >
            <div class="pz-view-content mx-auto flex max-w-7xl flex-col gap-4">
              <div class="pz-root font-pz text-pz-ink flex flex-col gap-4">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div
                    id="newAppointmentButtonRoot"
                    ref={dashboardRefs.newAppointmentButtonRoot}
                  ></div>
                  <a
                    id="agendaProfessionalsLink"
                    data-manage-workspace
                    href="#pessoas"
                    class={cx(pz.secondary, !canManage && 'hidden')}
                  >
                    Equipe{' '}
                    <span
                      id="profCountBadge"
                      ref={dashboardRefs.profCountBadge}
                      class="rounded bg-pz-soft px-1.5 text-xs font-semibold tabular-nums text-pz-muted"
                    >
                      0
                    </span>
                  </a>
                </div>
                <div id="attendancePendingRoot" ref={dashboardRefs.attendancePendingRoot}></div>
                <div id="agendaReadinessRoot" ref={dashboardRefs.agendaReadinessRoot}></div>
                <div id="agendaCalendarRoot" ref={dashboardRefs.agendaCalendarRoot}></div>
              </div>

              <section
                id="agendaBlocksSection"
                ref={dashboardRefs.agendaBlocksSection}
                data-manage-workspace
                class={cx(
                  'pz-root font-pz text-pz-ink flex flex-col gap-4 p-4 sm:p-5',
                  pz.panel,
                  !canManage && 'hidden',
                )}
                aria-labelledby="agendaBlocksHeading"
              ></section>

              <div id="agendaTableRoot" ref={dashboardRefs.agendaTableRoot}></div>
            </div>
          </section>
          <section
            id="viewHome"
            data-dashboard-view
            class={`${hidden('viewHome')}flex-1 overflow-y-auto relative`}
          >
            <div
              id="homeRoot"
              ref={dashboardRefs.homeRoot}
              class="pz-view-content pz-root font-pz text-pz-ink mx-auto flex max-w-7xl flex-col gap-4"
            ></div>
          </section>
          <section
            id="viewOrders"
            data-dashboard-view
            class={`${hidden('viewOrders')}flex-1 overflow-y-auto relative`}
          >
            <div
              id="ordersRoot"
              ref={dashboardRefs.ordersRoot}
              class="pz-view-content pz-root font-pz text-pz-ink mx-auto flex max-w-7xl flex-col gap-4"
            ></div>
          </section>
          <section
            id="viewQuotes"
            data-dashboard-view
            class={`${hidden('viewQuotes')}flex-1 overflow-y-auto relative`}
          >
            <div
              id="quotesRoot"
              ref={dashboardRefs.quotesRoot}
              class="pz-view-content pz-root font-pz text-pz-ink mx-auto flex max-w-7xl flex-col gap-4"
            ></div>
          </section>
          <section
            id="viewPeople"
            data-dashboard-view
            class={`${hidden('viewPeople')}flex-1 overflow-y-auto`}
            aria-labelledby="dashboardPageHeader"
          >
            <div
              id="professionalsRoot"
              ref={dashboardRefs.professionalsRoot}
              class="pz-view-content pz-root font-pz text-pz-ink mx-auto flex max-w-5xl flex-col gap-4"
            ></div>
          </section>
          <section
            id="viewConnections"
            data-dashboard-view
            class={`${hidden('viewConnections')}flex-1 overflow-y-auto`}
          >
            <div
              id="connectionsRoot"
              ref={dashboardRefs.connectionsRoot}
              class="pz-view-content pz-root font-pz text-pz-ink mx-auto flex max-w-5xl flex-col gap-4"
            ></div>
          </section>
          <section
            id="viewWorkspaceSettings"
            ref={dashboardRefs.viewWorkspaceSettings}
            data-dashboard-view
            class={`${hidden('viewWorkspaceSettings')}flex-1 overflow-y-auto relative`}
          >
            <div class="pz-view-content pz-root font-pz text-pz-ink mx-auto flex max-w-5xl flex-col gap-4">
              <section id="businessConfiguration" aria-label="Configurações do negócio">
                <div id="businessSettingsRoot" ref={dashboardRefs.businessSettingsRoot}>
                  <p class="m-0 p-8 text-center text-[13px] text-pz-muted">
                    Carregando configurações…
                  </p>
                </div>
              </section>
            </div>
          </section>
          <section
            id="viewOffers"
            data-dashboard-view
            class={`${hidden('viewOffers')}flex-1 overflow-y-auto p-4 lg:p-8`}
          >
            <div
              id="catalogRoot"
              ref={dashboardRefs.catalogRoot}
              class="pz-view-content max-w-5xl mx-auto"
            ></div>
          </section>
          <section
            id="viewAttendance"
            data-dashboard-view
            class={`${hidden('viewAttendance')}flex-1 overflow-y-auto`}
          >
            <div class="pz-view-content pz-root font-pz text-pz-ink mx-auto flex max-w-5xl flex-col gap-6">
              <div
                id="activationRoot"
                ref={dashboardRefs.activationRoot}
                class="flex flex-col gap-4"
              ></div>
              <div
                id="ruleOverview"
                ref={dashboardRefs.ruleOverview}
                class="space-y-6"
                hidden={!isConsultive}
              >
                <section
                  id="ruleDirectory"
                  ref={dashboardRefs.ruleDirectory}
                  aria-labelledby="ruleDirectoryHeading"
                ></section>
                <section
                  id="attendanceSimulation"
                  ref={dashboardRefs.attendanceSimulation}
                  data-channel-theme="whatsapp"
                  aria-labelledby="simulationHeading"
                  hidden
                ></section>
              </div>
              <section
                id="ruleEditor"
                ref={dashboardRefs.ruleEditor}
                class="max-w-3xl mx-auto space-y-5"
                aria-labelledby="ruleEditorHeading"
                hidden
              >
                <div id="ruleEditorRoot" ref={dashboardRefs.ruleEditorRoot} class="space-y-5"></div>
                <div id="draftSimulationSlot" ref={dashboardRefs.draftSimulationSlot}></div>
              </section>
              <div
                id="activationSimulationSlot"
                ref={dashboardRefs.activationSimulationSlot}
                class="flex flex-col gap-4"
              ></div>
            </div>
          </section>
          <section
            id="viewTracking"
            data-dashboard-view
            class={`${hidden('viewTracking')}flex-1 overflow-y-auto`}
          >
            <div id="trackingRoot" ref={dashboardRefs.trackingRoot}></div>
          </section>
          <section
            id="viewCrm"
            data-dashboard-view
            class={`${hidden('viewCrm')}flex-1 overflow-y-auto`}
          >
            <div class="pz-view-content pz-root font-pz text-pz-ink mx-auto flex max-w-7xl flex-col gap-4">
              <div id="paymentClaimsRoot" ref={dashboardRefs.paymentClaimsRoot}></div>
              <div id="crmRoot" ref={dashboardRefs.crmRoot} class="flex flex-col gap-4"></div>
            </div>
          </section>
          <section
            id="viewFollowup"
            data-dashboard-view
            class={`${hidden('viewFollowup')}flex-1 overflow-y-auto`}
          >
            <div
              id="followupRoot"
              ref={dashboardRefs.followupRoot}
              class="pz-view-content pz-root font-pz text-pz-ink mx-auto flex max-w-5xl flex-col gap-4"
            ></div>
          </section>
          <OverviewView hidden={view !== 'viewOverview'} />
          <section
            id="viewUnavailable"
            data-dashboard-view
            class={`${hidden('viewUnavailable')}flex-1 overflow-y-auto p-4 lg:p-8`}
            aria-labelledby="dashboardPageHeader"
          >
            <div class="max-w-3xl mx-auto pz-card">
              <p
                id="unavailableMessage"
                ref={dashboardRefs.unavailableMessage}
                class="pz-description"
                tabIndex={-1}
              >
                A página de Parâmetros foi removida.
              </p>
            </div>
          </section>
        </main>
        <div id="supportRoot" ref={dashboardRefs.supportRoot} class="contents"></div>
      </div>
      <ImageLightbox
        photo={photo}
        close={() => {
          lightboxPhoto.value = null;
        }}
      />

      <PendingEditDialog prompt={pendingPrompt} />

      <div id="agendaModalsRoot" ref={dashboardRefs.agendaModalsRoot}></div>

      <div id="professionalsModalRoot" ref={dashboardRefs.professionalsModalRoot}></div>

      <div id="workspaceDialogRoot" ref={dashboardRefs.workspaceDialogRoot}></div>

      <div
        id="toastNotification"
        class={`pz-toast font-pz fixed bottom-6 right-6 z-50 flex transform items-center gap-3 px-4 py-3 text-[13px] font-medium transition-all duration-200${notification.visible ? '' : ' translate-y-20 opacity-0'}`}
        data-toast-tone={notification.appearance.tone}
      >
        <span
          id="toastIcon"
          class={`pz-toast-icon is-${notification.appearance.tone}`}
          aria-hidden="true"
        >
          <PazoIcon name={notification.appearance.symbol} class="h-4 w-4" />
        </span>
        <span id="toastMsg" role="status">
          {notification.message && <span key={notification.revision}>{notification.message}</span>}
        </span>
      </div>
    </>
  );
}

export function mountDashboardShell() {
  const root = document.getElementById('dashboardRoot');
  if (!root) return;
  effect(() => {
    const initial = dashboardContext.workspaceSlug ? '' : 'viewOverview';
    const vertical = currentAccess.value?.vertical;
    const isConsultive = vertical ? verticalUsesChannelRules(vertical) : true;
    mountScreen(
      root,
      <DashboardShell
        view={sidebarPage.value?.view || initial}
        photo={lightboxPhoto.value}
        notification={toast.value}
        pendingPrompt={pendingEditPrompt.value}
        canManage={sidebarVisibility.value?.canManage ?? true}
        isConsultive={isConsultive}
      />,
    );
  });
}
