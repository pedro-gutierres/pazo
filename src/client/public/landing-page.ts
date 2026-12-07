(() => {
  const meta: Record<string, { title: string; subtitle: string; time: string }> = {
    whatsapp: {
      title: 'Atendimento WhatsApp',
      subtitle: 'Agenda em tempo real · Resposta imediata',
      time: '21:42',
    },
    instagram: {
      title: 'Direct Instagram',
      subtitle: 'Funil comercial · Qualificação e link',
      time: '19:18',
    },
  };

  function init() {
    const stage = document.getElementById('heroStage');
    const tabs = document.querySelectorAll<HTMLElement>('[data-preview-channel]');

    function selectPreview(ch: string | null, shouldFocus: boolean) {
      if (!stage || !ch || !meta[ch]) return;
      stage.setAttribute('data-channel-theme', ch);
      const titleEl = document.getElementById('heroStageTitle');
      const subtitleEl = document.getElementById('heroStageSubtitle');
      const timeEl = document.getElementById('heroStageTime');
      const waPanel = document.getElementById('previewPanelWhatsapp');
      const igPanel = document.getElementById('previewPanelInstagram');
      if (titleEl) titleEl.textContent = meta[ch].title;
      if (subtitleEl) subtitleEl.textContent = meta[ch].subtitle;
      if (timeEl) timeEl.textContent = meta[ch].time;
      if (waPanel) waPanel.hidden = ch !== 'whatsapp';
      if (igPanel) igPanel.hidden = ch !== 'instagram';
      tabs.forEach((tab) => {
        const active = tab.getAttribute('data-preview-channel') === ch;
        tab.setAttribute('aria-selected', String(active));
        tab.tabIndex = active ? 0 : -1;
        if (active && shouldFocus) tab.focus();
      });
    }

    tabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        selectPreview(tab.getAttribute('data-preview-channel'), false);
      });
      tab.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
          event.preventDefault();
          selectPreview(
            tab.getAttribute('data-preview-channel') === 'whatsapp' ? 'instagram' : 'whatsapp',
            true,
          );
        }
      });
    });

    fetch('/api/auth/me')
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { authenticated?: boolean } | null) => {
        if (data?.authenticated) {
          const button = document.getElementById('navRegisterBtn') as HTMLAnchorElement | null;
          if (button) {
            button.href = '/home';
            button.textContent = 'Abrir painel';
          }
          document.getElementById('navLoginBtn')?.classList.add('hidden');
        }
      })
      .catch(() => {});
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
