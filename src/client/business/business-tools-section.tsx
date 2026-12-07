import { useState } from 'preact/hooks';
import { pz } from '../../shared/pz-classes';
import {
  GROWTH_ADDONS,
  GROWTH_ADDON_IDS,
  VERTICAL_CLIENT_REGISTRY,
  VERTICAL_IDS,
  getClientVertical,
  resolveNicheTemplate,
  type AddonId,
  type GrowthAddonId,
  type VerticalId,
} from '../../shared/vertical-contract';
import { Badge, Button, PanelSection } from '../components';

export type BusinessToolsProps = {
  vertical: VerticalId;
  nicheTemplate: string | null;
  addons: readonly AddonId[];
  busy: boolean;
  onToggleAddon: (addon: AddonId, enabled: boolean) => void;
  onChangeVertical: (vertical: VerticalId, nicheTemplate: string | null) => void;
  onOpenAttendance: () => void;
  onOpenConnections: () => void;
};

const OPERATIONAL_TOOL_IDS: readonly ('agenda' | 'orders')[] = ['agenda', 'orders'];

const TOOL_DESCRIPTIONS: Record<GrowthAddonId | 'agenda' | 'orders', string> = {
  crm: 'Acompanhe cada contato em colunas, do primeiro oi até a venda fechada.',
  followup: 'Retome automaticamente quem parou de responder no WhatsApp.',
  tracking: 'Avise a Meta quando um anúncio gerar contato, horário ou venda.',
  agenda: 'Deixe a IA consultar horários livres e marcar atendimentos na agenda.',
  orders: 'Deixe a IA anotar pedidos pelo WhatsApp e acompanhe o preparo em colunas.',
};

export function BusinessToolsSection({
  vertical,
  nicheTemplate,
  addons,
  busy,
  onToggleAddon,
  onChangeVertical,
  onOpenAttendance,
  onOpenConnections,
}: BusinessToolsProps) {
  const [editingVertical, setEditingVertical] = useState(false);
  const [draftVertical, setDraftVertical] = useState<VerticalId>(vertical);
  const [draftNiche, setDraftNiche] = useState<string | null>(nicheTemplate);

  const currentDef = getClientVertical(vertical);
  const currentNiche = resolveNicheTemplate(vertical, nicheTemplate);
  const draftDef = getClientVertical(draftVertical);

  return (
    <>
      <PanelSection title="Mais ferramentas" data-business-card="more-tools">
        <div id="businessMoreTools" class="grid gap-3 sm:grid-cols-3">
          {[
            ...OPERATIONAL_TOOL_IDS.filter((id) => id !== vertical).map((id) => ({
              id: id as AddonId,
              name: VERTICAL_CLIENT_REGISTRY[id].name,
              description: TOOL_DESCRIPTIONS[id],
            })),
            ...GROWTH_ADDON_IDS.map((addonId) => ({
              id: addonId as AddonId,
              name: GROWTH_ADDONS[addonId].name,
              description: TOOL_DESCRIPTIONS[addonId],
            })),
          ].map((tool) => {
            const active = addons.includes(tool.id);
            return (
              <article
                key={tool.id}
                data-tool-card={tool.id}
                class="flex flex-col justify-between gap-3 rounded-xl border border-pz-line bg-pz-bg p-4"
              >
                <div class="flex flex-col gap-1.5">
                  <div class="flex items-center justify-between gap-2">
                    <h3 class="m-0 text-sm font-semibold text-pz-ink">{tool.name}</h3>
                    <Badge tone={active ? 'success' : 'neutral'} marker>
                      {active ? 'Ligada' : 'Desligada'}
                    </Badge>
                  </div>
                  <p class="m-0 text-[13px] leading-snug text-pz-muted">{tool.description}</p>
                </div>
                <div class="flex justify-end">
                  <Button
                    id={`btnToggleTool-${tool.id}`}
                    variant={active ? 'secondary' : 'primary'}
                    disabled={busy}
                    onClick={() => onToggleAddon(tool.id, !active)}
                  >
                    {active ? 'Desligar' : 'Ligar'}
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
      </PanelSection>

      <PanelSection title="Tipo do negócio" data-business-card="vertical-switch">
        <div id="businessVerticalCard" class="flex flex-col gap-3">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p class="m-0 text-sm font-semibold text-pz-ink">
                {currentNiche ? `${currentDef.name} · ${currentNiche.label}` : currentDef.name}
              </p>
              <p class="m-0 mt-0.5 text-[13px] text-pz-muted">
                Define o menu, o catálogo e como a IA conduz a conversa.
              </p>
            </div>
            <Button
              id="btnChangeBusinessVertical"
              disabled={busy}
              onClick={() => {
                setDraftVertical(vertical);
                setDraftNiche(nicheTemplate);
                setEditingVertical((prev) => !prev);
              }}
            >
              {editingVertical ? 'Cancelar' : 'Trocar tipo'}
            </Button>
          </div>
          {editingVertical && (
            <div
              id="businessVerticalSwitcher"
              class="flex flex-col gap-3 rounded-xl border border-pz-line bg-pz-soft p-4"
            >
              <div class="grid gap-3 sm:grid-cols-2">
                <label class={pz.field}>
                  Novo tipo
                  <select
                    id="selectBusinessVertical"
                    name="business_vertical"
                    data-native=""
                    class={pz.control}
                    value={draftVertical}
                    onChange={(event) => {
                      const next = event.currentTarget.value as VerticalId;
                      setDraftVertical(next);
                      setDraftNiche(null);
                    }}
                  >
                    {VERTICAL_IDS.map((id) => (
                      <option key={id} value={id}>
                        {VERTICAL_CLIENT_REGISTRY[id].name}
                      </option>
                    ))}
                  </select>
                </label>
                <label class={pz.field}>
                  Modelo do negócio
                  <select
                    id="selectBusinessNiche"
                    name="business_niche"
                    data-native=""
                    class={pz.control}
                    value={draftNiche ?? ''}
                    onChange={(event) => setDraftNiche(event.currentTarget.value || null)}
                  >
                    <option value="">Outro ({draftDef.name})</option>
                    {draftDef.nicheTemplates.map((template) => (
                      <option key={template.id} value={template.id}>
                        {template.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div class="flex justify-end gap-2">
                <Button
                  id="btnConfirmBusinessVertical"
                  variant="primary"
                  disabled={busy || (draftVertical === vertical && draftNiche === nicheTemplate)}
                  onClick={() => {
                    onChangeVertical(draftVertical, draftNiche);
                    setEditingVertical(false);
                  }}
                >
                  Confirmar troca
                </Button>
              </div>
            </div>
          )}
        </div>
      </PanelSection>

      <details id="businessDangerZone" data-collapsible="" class={`${pz.panel} p-5`}>
        <summary class="cursor-pointer list-none text-sm font-semibold text-pz-danger">
          Zona de perigo
        </summary>
        <div class="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-pz-line pt-4">
          <p class="m-0 max-w-xl text-[13px] text-pz-muted">
            Precisa pausar o atendimento automático ou desconectar o WhatsApp e o Instagram? Você
            pode desligar sem perder o histórico de conversas.
          </p>
          <div class="flex flex-wrap gap-2">
            <Button id="btnDangerPauseAi" onClick={onOpenAttendance}>
              Pausar IA
            </Button>
            <Button id="btnDangerConnections" onClick={onOpenConnections}>
              Gerenciar conexões
            </Button>
          </div>
        </div>
      </details>
    </>
  );
}
