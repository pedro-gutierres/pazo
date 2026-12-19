import type { PixReceipt } from '../../shared/pix-contract';
import { pz } from '../../shared/pz-classes';
import { IntegrationCard } from '../channels/integrations-cards';
import type { IntegrationsActions, IntegrationsState } from '../channels/integrations-panel';
import { Button, PanelSection } from '../components';

export type ReceiptsDraft = PixReceipt & {
  /** Sinal dos orçamentos, em %; só existe em quem trabalha com orçamento. */
  deposit_percent?: number;
};

export type PixState = {
  /** `null` quando não deu para ler a chave salva. */
  draft: ReceiptsDraft | null;
  saving: boolean;
  error: string;
};

export type BusinessReceiptsProps = {
  /** `null` nos negócios que não cobram por Pix na conversa. */
  pix: PixState | null;
  integrations: IntegrationsState;
  actions: {
    onPix: (patch: Partial<ReceiptsDraft>) => void;
    onSavePix: () => void;
    integration: IntegrationsActions;
  };
};

/** Recebimentos: um lugar só para a chave Pix, o sinal e o Mercado Pago. */
export function BusinessReceiptsSection({ pix, integrations, actions }: BusinessReceiptsProps) {
  const mercadoPago = integrations.integrations.find((item) => item.provider === 'mercadopago');
  if (!pix && !mercadoPago) return null;
  // Os campos ficam dentro do formulário das Configurações: Enter aqui salva o Pix, não o resto.
  const saveOnEnter = (event: KeyboardEvent) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    actions.onSavePix();
  };
  return (
    <PanelSection title="Recebimentos" data-business-card="receipts">
      {pix?.draft && (
        <div class="flex flex-col gap-3">
          <div class="grid gap-3 sm:grid-cols-2">
            <label class={pz.field}>
              Chave Pix
              <input
                id="receiptsPixKey"
                type="text"
                maxLength={140}
                class={pz.control}
                value={pix.draft.pix_key}
                onInput={(event) => actions.onPix({ pix_key: event.currentTarget.value })}
                onKeyDown={saveOnEnter}
                placeholder="CPF, CNPJ, celular, e-mail ou chave aleatória"
              />
            </label>
            <label class={pz.field}>
              Nome que aparece no Pix
              <input
                id="receiptsPixName"
                type="text"
                maxLength={160}
                class={pz.control}
                value={pix.draft.pix_recipient_name}
                onInput={(event) =>
                  actions.onPix({ pix_recipient_name: event.currentTarget.value })
                }
                onKeyDown={saveOnEnter}
                placeholder="Para conferir os comprovantes"
              />
            </label>
          </div>
          {pix.draft.deposit_percent !== undefined && (
            <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
              <label class={`${pz.field} w-40`}>
                Sinal para começar (%)
                <input
                  id="receiptsDeposit"
                  type="number"
                  min="0"
                  max="100"
                  class={pz.control}
                  value={pix.draft.deposit_percent}
                  onInput={(event) =>
                    actions.onPix({
                      deposit_percent: Math.min(
                        100,
                        Math.max(0, parseInt(event.currentTarget.value, 10) || 0),
                      ),
                    })
                  }
                  onKeyDown={saveOnEnter}
                />
              </label>
              {pix.draft.deposit_percent === 0 && (
                <p class="m-0 min-w-0 flex-1 text-[13px] text-pz-muted">
                  Sem sinal, o cliente aprova e você combina o pagamento direto com ele.
                </p>
              )}
            </div>
          )}
          <div class="flex justify-end">
            <Button id="btnSavePix" disabled={pix.saving} onClick={actions.onSavePix}>
              {pix.saving ? 'Salvando…' : 'Salvar recebimentos'}
            </Button>
          </div>
        </div>
      )}
      {pix?.error && (
        <p id="receiptsPixError" role="alert" class="m-0 text-sm text-pz-danger">
          {pix.error}
        </p>
      )}
      {integrations.notice && integrations.noticeProvider === 'mercadopago' && (
        <p id="receiptsNotice" role="status" class={pz.hint}>
          {integrations.notice}
        </p>
      )}
      {mercadoPago && (
        <IntegrationCard
          item={mercadoPago}
          highlighted={false}
          busy={integrations.busy === 'mercadopago'}
          actions={actions.integration}
        />
      )}
    </PanelSection>
  );
}
