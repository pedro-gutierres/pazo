import type { AttendanceSettings } from '../../attendance/profiles/attendance-settings-contract';
import { playbookLimits, ruleBehaviorTextLimits, ruleTextLimits } from '../../rules/contract';
import { pz } from '../../shared/pz-classes';
import { InputField, SelectField, TextAreaField } from '../components';

export type AttendancePreferencesView = {
  settings: AttendanceSettings;
  dirty: boolean;
  saving: boolean;
  error: string;
};

type AnswerRow = { question: string; answer: string; target_id?: string };
type AnswerListKind = 'faq_items' | 'objections';

function AnswerList({
  kind,
  rows,
  onChange,
}: {
  kind: AnswerListKind;
  rows: AnswerRow[];
  onChange: (rows: AnswerRow[]) => void;
}) {
  const faq = kind === 'faq_items';
  const first = faq ? 'Pergunta' : 'Objeção';
  const patch = (index: number, next: Partial<AnswerRow>) =>
    onChange(rows.map((row, rowIndex) => (rowIndex === index ? { ...row, ...next } : row)));
  return (
    <fieldset class="flex flex-col gap-3">
      <legend class="mb-2 font-semibold">{faq ? 'Perguntas frequentes' : 'Objeções'}</legend>
      {rows.map((row, index) => (
        <div key={index} class="flex flex-col gap-2 rounded-lg bg-pz-soft p-3">
          <InputField
            id={`attendance-${kind}-first-${index}`}
            label={`${first} ${index + 1}`}
            value={row.question}
            maxLength={ruleTextLimits.short}
            required
            onInput={(event) => patch(index, { question: event.currentTarget.value })}
          />
          <TextAreaField
            id={`attendance-${kind}-answer-${index}`}
            label="Como responder?"
            value={row.answer}
            maxLength={ruleTextLimits.answer}
            rows={2}
            required
            onInput={(event) => patch(index, { answer: event.currentTarget.value })}
          />
          <button
            type="button"
            class={`${pz.secondary} self-end`}
            aria-label={`Remover ${first.toLocaleLowerCase('pt-BR')} ${index + 1}`}
            onClick={() => onChange(rows.filter((_, rowIndex) => rowIndex !== index))}
          >
            Remover
          </button>
        </div>
      ))}
      <button
        type="button"
        class={`${pz.secondary} self-start`}
        disabled={rows.length >= playbookLimits[kind]}
        onClick={() => onChange([...rows, { question: '', answer: '' }])}
      >
        {faq ? 'Adicionar pergunta' : 'Adicionar objeção'}
      </button>
    </fieldset>
  );
}

const tones = [
  { value: '', label: 'Acompanhar o tom do cliente' },
  { value: 'acolhedor', label: 'Acolhedor' },
  { value: 'sofisticado', label: 'Sofisticado' },
  { value: 'tecnico', label: 'Técnico' },
] as const;

const pricing = [
  { value: '', label: 'Usar os preços cadastrados' },
  { value: 'direto', label: 'Informar o preço diretamente' },
  { value: 'valor_produto', label: 'Informar o preço e explicar o valor do produto' },
  { value: 'nunca', label: 'Não informar preços' },
  { value: 'avaliacao', label: 'Combinar uma avaliação' },
  { value: 'a_partir_de', label: 'Informar o valor inicial' },
  { value: 'tabela_fixa', label: 'Informar o valor da tabela' },
] as const;

const handoff = [
  { value: '', label: 'Conforme a conversa' },
  { value: 'aguardar_especialista', label: 'Pedir que aguarde neste chat' },
  { value: 'contato_suporte', label: 'Indicar outro número de WhatsApp' },
] as const;

const effort = [
  { value: '', label: 'Automático' },
  { value: 'low', label: 'Responder mais rápido' },
  { value: 'medium', label: 'Pensar mais antes de responder' },
] as const;

const advancedText = [
  { key: 'prices_note', label: 'O que dizer sobre preços?' },
  { key: 'booking_guidance', label: 'O que conferir antes de marcar um horário?' },
  { key: 'message_style', label: 'Como escrever as mensagens?' },
  { key: 'emoji_style', label: 'Quando usar emojis?' },
  { key: 'advanced_prompt', label: 'Outras instruções para o atendimento' },
] as const;

export function AttendancePreferencesForm({
  view,
  onChange,
  onSave,
  onOpenIdentity,
}: {
  view: AttendancePreferencesView;
  onChange: (settings: AttendanceSettings) => void;
  onSave: () => void;
  onOpenIdentity?: () => void;
}) {
  const { settings, dirty, saving, error } = view;
  const change = (part: Partial<AttendanceSettings>) => onChange({ ...settings, ...part });
  const behavior = (part: Partial<AttendanceSettings['behavior']>) =>
    change({ behavior: { ...settings.behavior, ...part } });
  return (
    <details open class={`${pz.panel} p-5 [&[open]>summary]:mb-4`}>
      <summary class="cursor-pointer text-base font-semibold">Como a IA responde?</summary>
      <div class="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-pz-soft px-3 py-2 text-[13px] text-pz-muted">
        <span id="attendancePreferencesScope">Vale para todos os atendimentos</span>
        {onOpenIdentity && (
          <button
            type="button"
            class="border-0 bg-transparent p-0 text-[13px] font-medium text-pz-ink underline underline-offset-4"
            onClick={onOpenIdentity}
          >
            Editar identidade
          </button>
        )}
      </div>
      <form
        class="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (dirty && !saving) onSave();
        }}
      >
        <fieldset class="flex flex-col gap-4" disabled={saving}>
          <div class="grid gap-4 sm:grid-cols-2">
            <SelectField
              id="attendanceTone"
              label="Tom de voz"
              value={settings.behavior.tone ?? ''}
              options={[...tones]}
              onChange={(event) => {
                const selected = tones.find((item) => item.value === event.currentTarget.value);
                behavior({ tone: selected?.value || undefined });
              }}
            />
            <InputField
              id="attendanceReplyDelay"
              label="Quantos segundos esperar para responder?"
              value={settings.behavior.response_delay_seconds ?? ''}
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={3}
              placeholder="Automático"
              onInput={(event) => {
                const value = event.currentTarget.value;
                if (/^\d{0,3}$/.test(value))
                  behavior({ response_delay_seconds: value ? Number(value) : undefined });
              }}
            />
          </div>
          <label class="flex items-center gap-2 text-sm">
            <input
              class={pz.checkbox}
              type="checkbox"
              checked={settings.behavior.voice_replies === true}
              onChange={(event) => behavior({ voice_replies: event.currentTarget.checked })}
            />
            Responder em áudio quando a conversa começa com áudio no WhatsApp
          </label>
          <TextAreaField
            id="attendanceExtraInstructions"
            label="O que mais a IA precisa saber para responder?"
            rows={2}
            maxLength={ruleBehaviorTextLimits.custom_instructions}
            value={settings.behavior.custom_instructions ?? ''}
            onInput={(event) => behavior({ custom_instructions: event.currentTarget.value })}
          />
          <details class="rounded-lg border border-pz-line p-4 [&[open]>summary]:mb-4">
            <summary class="cursor-pointer font-semibold">Preços, encaminhamento e voz</summary>
            <div class="flex flex-col gap-4">
              <SelectField
                id="attendancePrice"
                label="Como falar sobre preços?"
                value={settings.behavior.price_strategy ?? ''}
                options={[...pricing]}
                onChange={(event) => {
                  const option = pricing.find((item) => item.value === event.currentTarget.value);
                  behavior({ price_strategy: option?.value || undefined });
                }}
              />
              <SelectField
                id="attendanceHandoff"
                label="O que fazer quando a IA não souber responder?"
                value={settings.behavior.unfilled_fallback ?? ''}
                options={[...handoff]}
                onChange={(event) => {
                  const option = handoff.find((item) => item.value === event.currentTarget.value);
                  behavior({ unfilled_fallback: option?.value || undefined });
                }}
              />
              {settings.behavior.unfilled_fallback === 'contato_suporte' && (
                <InputField
                  id="attendanceSupportPhone"
                  label="WhatsApp para encaminhamento"
                  type="tel"
                  maxLength={ruleBehaviorTextLimits.handoff_phone}
                  value={settings.behavior.handoff_phone ?? ''}
                  onInput={(event) => behavior({ handoff_phone: event.currentTarget.value })}
                />
              )}
              <InputField
                id="attendanceVoice"
                label="Voz personalizada do ElevenLabs"
                maxLength={ruleBehaviorTextLimits.voice_id}
                value={settings.behavior.voice_id ?? ''}
                onInput={(event) => behavior({ voice_id: event.currentTarget.value })}
              />
              <SelectField
                id="attendanceEffort"
                label="Quanto tempo a IA dedica à resposta?"
                value={settings.behavior.effort === 'auto' ? '' : (settings.behavior.effort ?? '')}
                options={[...effort]}
                onChange={(event) => {
                  const option = effort.find((item) => item.value === event.currentTarget.value);
                  behavior({ effort: option?.value || undefined });
                }}
              />
              <label class="flex items-center gap-2 text-sm">
                <input
                  class={pz.checkbox}
                  type="checkbox"
                  checked={settings.behavior.split_messages === true}
                  onChange={(event) => behavior({ split_messages: event.currentTarget.checked })}
                />
                Dividir respostas longas em mensagens menores
              </label>
              {advancedText.map(({ key, label }) => (
                <TextAreaField
                  key={key}
                  id={`attendance-${key}`}
                  label={label}
                  rows={2}
                  maxLength={ruleBehaviorTextLimits[key]}
                  value={settings.behavior[key] ?? ''}
                  onInput={(event) => behavior({ [key]: event.currentTarget.value })}
                />
              ))}
            </div>
          </details>
          <AnswerList
            kind="faq_items"
            rows={settings.faq_items}
            onChange={(faq_items) => change({ faq_items })}
          />
          <AnswerList
            kind="objections"
            rows={settings.objections.map(({ trigger, response, target_id }) => ({
              question: trigger,
              answer: response,
              target_id,
            }))}
            onChange={(rows) =>
              change({
                objections: rows.map(({ question, answer, target_id }) => ({
                  trigger: question,
                  response: answer,
                  target_id,
                })),
              })
            }
          />
          <TextAreaField
            id="attendanceEscalation"
            label="Quando a IA deve chamar alguém da equipe?"
            rows={2}
            maxLength={ruleTextLimits.long}
            value={settings.escalation ?? ''}
            onInput={(event) => change({ escalation: event.currentTarget.value })}
          />
        </fieldset>
        {error && (
          <p role="alert" class="text-sm text-pz-danger">
            {error}
          </p>
        )}
        <button type="submit" class={`${pz.primary} self-end`} disabled={!dirty || saving}>
          Salvar preferências
        </button>
      </form>
    </details>
  );
}
