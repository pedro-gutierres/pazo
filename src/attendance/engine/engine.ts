import { attendanceBehavior } from '../profiles/attendance-settings-repo';
import { askClaudeTurn, type ToolResultBlock } from '../../shared/claude';
import {
  createEngineState,
  prepareEngineContext,
  type AttendanceEngineInput,
  type AttendanceEngineResult,
} from './engine-context';
import { finalizeEngineReply } from './engine-postprocess';
import { executeEngineTool } from './engine-tool-runner';

export type {
  AttendanceEngineInput,
  AttendanceEngineResult,
  AttendanceRuntime,
  BookAppointmentInput,
  BookAppointmentOutcome,
  MeetingProposalOutcome,
} from './engine-context';

const MAX_TOOL_ROUNDS = 4;

export async function runAttendanceEngine(
  input: AttendanceEngineInput,
): Promise<AttendanceEngineResult | null> {
  if (input.settings || input.behaviorOverrides) {
    const { rule, promptRule, behaviorOverrides } = input;
    input = {
      ...input,
      rule: rule && {
        ...rule,
        behavior: attendanceBehavior(input.settings, rule.behavior, behaviorOverrides),
      },
      promptRule: promptRule && {
        ...promptRule,
        behavior: attendanceBehavior(
          input.promptSettings ?? input.settings,
          promptRule.behavior,
          behaviorOverrides,
        ),
      },
    };
  }
  const { env, mode, channel, runtime } = input;
  const ctx = prepareEngineContext(input);
  const state = createEngineState();

  // Fica verdadeiro quando a última rodada usou ferramentas e ninguém escreveu depois.
  let toolsPending = false;
  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    toolsPending = false;
    if (runtime.beforeModel && !(await runtime.beforeModel())) return null;

    const turn = await askClaudeTurn(
      env,
      { mode, channel, effort: ctx.effort, tenantId: input.tenantId },
      ctx.system,
      ctx.messages,
      ctx.tools,
    );
    if (turn.text) state.finalText = turn.text;

    if (!turn.toolUses.length) break;

    const toolResults: ToolResultBlock[] = [];
    const orderedTools = [
      ...turn.toolUses.filter((tool) => tool.name === 'registrar_evidencia_qualificacao'),
      ...turn.toolUses.filter((tool) => tool.name !== 'registrar_evidencia_qualificacao'),
    ];

    for (const tool of orderedTools) {
      const outcome = await executeEngineTool(tool.name, tool.input ?? {}, input, ctx, state);
      if (outcome.aborted) return null;

      toolResults.push({
        type: 'tool_result',
        tool_use_id: tool.id,
        content: JSON.stringify(outcome.payload),
        ...(outcome.isError ? { is_error: true } : {}),
      });
    }

    if (state.canonicalReply) break;

    // If the model already returned visible text alongside only non-error terminal/silent calls and stopped naturally, no extra round needed.
    const onlySilentTools = turn.toolUses.every((t) => ctx.silentToolNames.has(t.name));
    const anyError = toolResults.some((res) => res.is_error === true);
    if (turn.stopReason !== 'tool_use' && turn.text && onlySilentTools && !anyError) {
      break;
    }

    ctx.messages.push({ role: 'assistant', content: turn.content });
    ctx.messages.push({
      role: 'user',
      content: turn.toolUses.map(
        (tool) => toolResults.find((result) => result.tool_use_id === tool.id)!,
      ),
    });
    toolsPending = true;
  }

  // As rodadas acabaram com ferramentas já feitas (um pedido registrado, um link criado) e sem
  // texto depois delas: uma última chamada, sem ferramentas, escreve a resposta. Sem ela, o
  // cliente recebia a mensagem genérica e repetia o pedido.
  if (toolsPending && !state.canonicalReply) {
    if (runtime.beforeModel && !(await runtime.beforeModel())) return null;
    const closing = await askClaudeTurn(
      env,
      { mode, channel, effort: ctx.effort, tenantId: input.tenantId, textOnly: true },
      ctx.system,
      ctx.messages,
      ctx.tools,
    );
    if (closing.text) state.finalText = closing.text;
  }

  return finalizeEngineReply(input, ctx, state);
}
