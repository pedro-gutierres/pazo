import { Button } from '../components';
import { AlertIcon } from '../components/icons';

export function NewAppointmentButton({
  enabled,
  complete,
  onOpen,
}: {
  enabled: boolean;
  complete: boolean;
  onOpen: () => void;
}) {
  return (
    <Button
      id="btnNewAppointmentAgenda"
      variant="primary"
      disabled={!enabled}
      title={complete ? 'Criar agendamento' : 'Preencha as informações essenciais para agendar'}
      onClick={onOpen}
    >
      <span aria-hidden="true">+</span> Novo agendamento
    </Button>
  );
}

export function AgendaReadiness({
  missing,
  solo,
  canManage,
  onConfigure,
}: {
  missing: string[];
  solo: boolean;
  canManage: boolean;
  onConfigure: () => void;
}) {
  return (
    <div
      id="agendaCrucialLockBanner"
      class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-pz-line bg-pz-panel p-3.5"
      hidden={!canManage || !missing.length}
    >
      <div class="flex items-start gap-2.5">
        <span class="mt-0.5 text-pz-attention-mark">
          <AlertIcon size={16} />
        </span>
        <div class="text-[13px]">
          <b id="agendaCrucialLockTitle" class="block font-semibold text-pz-ink">
            {solo
              ? 'Complete suas informações em Configurações'
              : 'Complete as informações em Configurações'}
          </b>
          <p id="agendaCrucialLockDetails" class="m-0 text-pz-muted">
            {missing.length
              ? `Complete em Configurações: ${missing.join(' • ')}.`
              : 'As informações essenciais estão salvas.'}
          </p>
        </div>
      </div>
      <Button id="agendaCrucialLockBtn" onClick={onConfigure}>
        Preencher informações
      </Button>
    </div>
  );
}
