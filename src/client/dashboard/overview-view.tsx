import { dashboardRefs } from './mounts';

// O conteúdo é desenhado pelo Preact (src/client/overview/overview-screen.tsx).
export function OverviewView({ hidden }: { hidden: boolean }) {
  return (
    <section
      id="viewOverview"
      data-dashboard-view
      class={`${hidden ? 'hidden ' : ''}flex-1 overflow-y-auto`}
    >
      <div class="pz-view-content pz-root font-pz text-pz-ink mx-auto w-full">
        <div id="overviewRoot" ref={dashboardRefs.overviewRoot}></div>
      </div>
    </section>
  );
}
