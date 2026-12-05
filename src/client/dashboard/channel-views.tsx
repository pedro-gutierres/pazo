import { dashboardRefs } from './mounts';

// Páginas de conexão dos canais. whatsapp-connect.ts e instagram-connect.ts montam os cartões em Preact.
export function WhatsappConnectionView({ hidden }: { hidden: boolean }) {
  return (
    <section
      data-dashboard-view
      id="viewSettings"
      class={`${hidden ? 'hidden ' : ''}flex-1 overflow-y-auto relative`}
    >
      <div
        id="whatsappSettingsRoot"
        ref={dashboardRefs.whatsappSettingsRoot}
        class="pz-view-content pz-root font-pz text-pz-ink mx-auto flex max-w-5xl flex-col gap-4"
      />
    </section>
  );
}

export function InstagramConnectionView({ hidden }: { hidden: boolean }) {
  return (
    <section
      data-dashboard-view
      id="viewInstagramSettings"
      class={`${hidden ? 'hidden ' : ''}flex-1 overflow-y-auto relative`}
    >
      <div
        id="instagramSettingsRoot"
        ref={dashboardRefs.instagramSettingsRoot}
        class="pz-view-content pz-root font-pz text-pz-ink mx-auto flex max-w-5xl flex-col gap-4"
      />
    </section>
  );
}
