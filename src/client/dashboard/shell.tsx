import { pz } from '../../shared/pz-classes';
import { PazoIcon } from '../components/pazo-icon';
import { ImageLightbox, lightboxPhoto } from '../chat/image-lightbox';
import { mountScreen } from '../components/mount';
import { dashboardContext } from '../core/context';
import { effect } from '@preact/signals';
import { sidebarPage } from '../core/state';
import { InstagramConnectionView, WhatsappConnectionView } from './channel-views';
import { OverviewView } from './overview-view';

function DashboardShell({ view, photo }: { view: string; photo: typeof lightboxPhoto.value }) {
  const hidden = (section: string) => (view === section ? '' : 'hidden ');
  const offers = JSON.stringify(dashboardContext.billingOffers ?? []);
  return (
    <>
      <div id="sidebarRoot" class="contents"></div>
      <div class="pz-dashboard-layout">
        <main class="pz-dashboard-content">
          <div id="dashboardHeaderRoot" class="contents"></div>
          <section
            id="viewAccount"
            data-dashboard-view
            class={`${hidden('viewAccount')}flex-1 overflow-y-auto`}
          >
            <div
              id="accountSettingsRoot"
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
            <select id="conversationChannel" data-native hidden>
              <option value="whatsapp">WhatsApp</option>
              <option value="instagram">Instagram</option>
            </select>
            <div
              id="chatRoot"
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
                  <div id="newAppointmentButtonRoot"></div>
                  <a
                    id="agendaProfessionalsLink"
                    data-manage-workspace
                    data-team-only
                    href="#agenda/profissionais"
                    class={pz.secondary}
                  >
                    Profissionais{' '}
                    <span
                      id="profCountBadge"
                      class="rounded bg-pz-soft px-1.5 text-xs font-semibold tabular-nums text-pz-muted"
                    >
                      0
                    </span>
                  </a>
                </div>
                <div id="attendancePendingRoot"></div>
                <div id="agendaReadinessRoot"></div>
                <div id="agendaCalendarRoot"></div>
              </div>

              <section
                id="agendaBlocksSection"
                data-manage-workspace
                class="pz-root font-pz text-pz-ink ${pz.panel} flex flex-col gap-4 p-4 sm:p-5"
                aria-labelledby="agendaBlocksHeading"
              ></section>

              <div id="agendaTableRoot"></div>
            </div>
          </section>
          <section
            id="viewProfessionals"
            data-dashboard-view
            class={`${hidden('viewProfessionals')}flex-1 overflow-y-auto`}
            aria-labelledby="dashboardPageHeader"
          >
            <div
              id="professionalsRoot"
              class="pz-view-content pz-root font-pz text-pz-ink mx-auto flex max-w-5xl flex-col gap-4"
            ></div>
          </section>
          <WhatsappConnectionView hidden={view !== 'viewSettings'} />
          <InstagramConnectionView hidden={view !== 'viewInstagramSettings'} />
          <section
            id="viewWorkspaceSettings"
            data-dashboard-view
            class={`${hidden('viewWorkspaceSettings')}flex-1 overflow-y-auto relative`}
          >
            <div class="pz-view-content pz-root font-pz text-pz-ink mx-auto flex max-w-5xl flex-col gap-4">
              <section id="businessConfiguration" aria-label="Configurações do negócio">
                <div id="businessSettingsRoot">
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
            <div id="catalogRoot" class="pz-view-content max-w-5xl mx-auto"></div>
          </section>
          <section
            id="viewRules"
            data-dashboard-view
            class={`${hidden('viewRules')}flex-1 overflow-y-auto p-4 lg:p-8`}
          >
            <div class="pz-view-content max-w-5xl mx-auto space-y-6">
              <div id="ruleOverview" class="space-y-6">
                <section id="ruleDirectory" aria-labelledby="ruleDirectoryHeading"></section>
                <section
                  id="attendanceSimulation"
                  data-channel-theme="whatsapp"
                  aria-labelledby="simulationHeading"
                  hidden
                ></section>
              </div>
              <section
                id="ruleEditor"
                class="max-w-3xl mx-auto space-y-5"
                aria-labelledby="ruleEditorHeading"
                hidden
              >
                <div id="ruleEditorRoot" class="space-y-5"></div>
                <div id="draftSimulationSlot"></div>
              </section>
            </div>
          </section>
          <section
            id="viewActivation"
            data-dashboard-view
            class={`${hidden('viewActivation')}flex-1 overflow-y-auto`}
          >
            <div class="pz-view-content pz-root font-pz text-pz-ink mx-auto flex max-w-5xl flex-col gap-4">
              <div id="activationRoot" class="flex flex-col gap-4"></div>
            </div>
          </section>
          <section
            id="viewTracking"
            data-dashboard-view
            class={`${hidden('viewTracking')}flex-1 overflow-y-auto`}
          >
            <div id="trackingRoot"></div>
          </section>
          <section
            id="viewCrm"
            data-dashboard-view
            class={`${hidden('viewCrm')}flex-1 overflow-y-auto`}
          >
            <div class="pz-view-content pz-root font-pz text-pz-ink mx-auto flex max-w-7xl flex-col gap-4">
              <div id="paymentClaimsRoot"></div>
              <div id="crmRoot" class="flex flex-col gap-4"></div>
            </div>
          </section>
          <section
            id="viewFollowup"
            data-dashboard-view
            class={`${hidden('viewFollowup')}flex-1 overflow-y-auto`}
          >
            <div
              id="followupRoot"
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
              <p id="unavailableMessage" class="pz-description" tabIndex={-1}>
                A página de Parâmetros foi removida.
              </p>
            </div>
          </section>
        </main>
        <div id="supportRoot" class="contents"></div>
      </div>
      <ImageLightbox
        photo={photo}
        close={() => {
          lightboxPhoto.value = null;
        }}
      />

      <div id="agendaModalsRoot"></div>

      <div id="professionalsModalRoot"></div>

      <div id="workspaceDialogRoot"></div>

      <div
        id="toastNotification"
        class="pz-toast font-pz fixed bottom-6 right-6 z-50 flex translate-y-20 transform items-center gap-3 px-4 py-3 text-[13px] font-medium opacity-0 transition-all duration-200"
      >
        <span id="toastIcon" class="pz-toast-icon is-success" aria-hidden="true">
          <PazoIcon name="circle-check" class="h-4 w-4" />
        </span>
        <span id="toastMsg" role="status"></span>
      </div>
    </>
  );
}

export function mountDashboardShell() {
  const root = document.getElementById('dashboardRoot');
  if (!root) return;
  effect(() => {
    const initial = dashboardContext.workspaceSlug ? '' : 'viewOverview';
    mountScreen(
      root,
      <DashboardShell view={sidebarPage.value?.view || initial} photo={lightboxPhoto.value} />,
    );
  });
}
