import assert from 'node:assert/strict';

/** Mesmo gesto do painel ao salvar ofertas que pausam uma conexão ligada. */
export async function confirmSelection(send: (impactId?: string) => Promise<Response>) {
  const first = await send();
  if (first.status !== 409) return first;
  const result = (await first.clone().json()) as {
    code?: string;
    impact?: { impactId: string; requiresPause: boolean };
  };
  if (result.code !== 'IMPACT_REVIEW_REQUIRED') return first;
  assert.ok(result.impact?.requiresPause);
  assert.ok(result.impact.impactId);
  return send(result.impact.impactId);
}
