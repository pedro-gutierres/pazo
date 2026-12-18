import { onSystemAppearanceChange, paintAppearance, readAppearance } from '../core/appearance';

// Roda antes da primeira pintura. O painel usa a escolha feita no menu Conta (e a acompanha em
// `core/theme.ts`); as páginas públicas seguem sempre o aparelho da pessoa.
if (document.getElementById('pazo-context')) {
  paintAppearance(readAppearance());
  try {
    if (sessionStorage.getItem('pazo_entry_reveal') === '1') {
      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        document.documentElement.classList.add('pz-entry-pending');
      }
      window.setTimeout(() => {
        document.documentElement.classList.remove('pz-entry-pending', 'pz-entry-revealing');
        sessionStorage.removeItem('pazo_entry_reveal');
      }, 12000);
    }
  } catch {
    /* Storage may be unavailable in restricted contexts. */
  }
} else {
  paintAppearance('system');
  onSystemAppearanceChange(() => paintAppearance('system'));
}
