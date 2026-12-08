import { pz } from '../../shared/pz-classes';
import {
  GROWTH_ADDONS,
  GROWTH_ADDON_IDS,
  type GrowthAddonId,
} from '../../shared/vertical-contract';
import { Badge, Button, PanelSection } from '../components';

export type BusinessToolsProps = {
  addons: readonly GrowthAddonId[];
  busy: boolean;
  onToggleAddon: (addon: GrowthAddonId, enabled: boolean) => void;
  onOpenAttendance: () => void;
  onOpenConnections: () => void;
};

const TOOL_DESCRIPTIONS: Record<GrowthAddonId, string> = {
  crm: 'Acompanhe cada contato em colunas, do primeiro oi até a venda fechada.',
  followup: 'Retome automaticamente quem parou de responder no WhatsApp.',
  tracking: 'Avise a Meta quando um anúncio gerar contato, horário ou venda.',
};

export function BusinessToolsSection({
  addons,
  busy,
  onToggleAddon,
  onOpenAttendance,
  onOpenConnections,
}: BusinessToolsProps) {
  return (
    <>
      <PanelSection title="Mais ferramentas" data-business-card="more-tools">
        <div id="businessMoreTools" class="grid gap-3 sm:grid-cols-3">
          {GROWTH_ADDON_IDS.map((addonId) => ({
            id: addonId,
            name: GROWTH_ADDONS[addonId].name,
            description: TOOL_DESCRIPTIONS[addonId],
          })).map((tool) => {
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
