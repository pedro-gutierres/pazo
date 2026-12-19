// Quem o dono já chamou pelo Início, neste aparelho. Some da lista por duas semanas.

const STORAGE_KEY = 'pazo_home_called';
const KEPT_MS = 14 * 86_400_000;

function read(now: number): Record<string, number> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    if (!saved || typeof saved !== 'object') return {};
    return Object.fromEntries(
      Object.entries(saved).filter(([, at]) => typeof at === 'number' && now - at < KEPT_MS),
    );
  } catch {
    return {};
  }
}

export const calledPeople = (now = Date.now()) => Object.keys(read(now));

export function rememberCalled(id: string, now = Date.now()) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...read(now), [id]: now }));
  } catch {
    /* Sem armazenamento, a pessoa só volta a aparecer. */
  }
}
