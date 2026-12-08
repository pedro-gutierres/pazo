import { presetForNiche } from '../shared/business-presets';
import { askAssistantClaude } from '../shared/claude';
import type { Env } from '../shared/types';
import {
  VERTICAL_IDS,
  getClientVertical,
  isVerticalId,
  listClientVerticals,
  resolveNicheTemplate,
} from '../shared/vertical-contract';
import { classifyBusinessDescription, type WorkspaceSuggestion } from './workspace-contract';

export async function suggestBusinessVertical(
  env: Env,
  description: string,
): Promise<WorkspaceSuggestion> {
  const heuristic = classifyBusinessDescription(description);
  if (heuristic.niche_template || !env.ANTHROPIC_API_KEY?.trim()) {
    return heuristic;
  }

  const verticalLines = listClientVerticals().map((vertical) => {
    const templates = vertical.nicheTemplates.map((template) => template.id).join(', ');
    return `- ${vertical.id} (modelos: ${templates}${templates ? ', ou null' : 'null'})`;
  });
  const system = [
    'Classifique o negócio descrito pelo usuário em uma das verticais do Pazo:',
    ...verticalLines,
    `Responda SOMENTE com JSON: {"vertical":"${VERTICAL_IDS.join('|')}","niche_template":"id_ou_null","label":"nome curto em português"}`,
  ].join('\n');

  try {
    const raw = await askAssistantClaude(env, 'support', system, [
      { role: 'user', content: description.trim() },
    ]);
    const cleaned = raw
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    const parsed = JSON.parse(start >= 0 && end > start ? cleaned.slice(start, end + 1) : cleaned);
    if (parsed && isVerticalId(parsed.vertical)) {
      const def = getClientVertical(parsed.vertical);
      const rawNiche = typeof parsed.niche_template === 'string' ? parsed.niche_template : null;
      const validNiche = resolveNicheTemplate(parsed.vertical, rawNiche);
      const label =
        validNiche?.label ||
        (typeof parsed.label === 'string' && parsed.label.trim().slice(0, 60)) ||
        def.name;
      return {
        preset_id: presetForNiche(parsed.vertical, validNiche?.id ?? null),
        vertical: parsed.vertical,
        niche_template: validNiche?.id ?? null,
        label,
        default_addons: [...def.defaultAddons],
        asks_solo_or_team: def.asksSoloOrTeam,
      };
    }
  } catch {
    // Fallback silencioso para a heurística local.
  }
  return heuristic;
}
