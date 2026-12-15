import type { Env, SupportedChannel } from './types';
import { logInfo, logWarn } from './log';

export interface SystemPromptParts {
  staticPrompt: string;
  dynamicContext: string;
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface ImageAttachment {
  mimeType: string;
  base64Data: string;
}
export type SimulationAttachment = ImageAttachment;

export interface ClaudeTool {
  name: string;
  description: string;
  input_schema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
  cache_control?: { type: 'ephemeral' };
}

type VisionMime = 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp';
export interface TextBlock {
  type: 'text';
  text: string;
}
export interface ImageBlock {
  type: 'image';
  source: { type: 'base64'; media_type: VisionMime; data: string };
}
export interface PdfBlock {
  type: 'document';
  source: { type: 'base64'; media_type: 'application/pdf'; data: string };
}
export interface ToolUseBlock {
  type: 'tool_use';
  id: string;
  name: string;
  input: Record<string, unknown>;
}
export interface ToolResultBlock {
  type: 'tool_result';
  tool_use_id: string;
  content: string;
  is_error?: boolean;
}
export type ClaudeContentBlock = TextBlock | ImageBlock | PdfBlock | ToolUseBlock | ToolResultBlock;
export type ClaudeMessage = {
  role: ChatTurn['role'];
  content: string | ClaudeContentBlock[];
};

interface TokenUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
}
interface ClaudeResponse {
  content?: (TextBlock | ToolUseBlock)[];
  stop_reason?: string;
  usage?: TokenUsage;
}
interface ClaudeOptions {
  apiKey: string;
  model: string;
  effort: string;
  tenantId?: string;
  apiVersion: string;
  channel: SupportedChannel | 'support' | 'simulation' | 'onboarding';
  signal: AbortSignal;
  /** Resposta em JSON com esquema fixo (structured outputs). */
  jsonSchema?: Record<string, unknown>;
  maxTokens?: number;
  /** Troca de modelo pelo servidor quando o modelo recusa (`fallbacks: "default"`). */
  serverFallback?: boolean;
  /** Proíbe ferramentas nesta chamada (`tool_choice: none`): o modelo só escreve. */
  textOnly?: boolean;
  request?: (url: string, init: RequestInit) => Promise<Response>;
}

export interface ClaudeTurnResult {
  text: string;
  toolUses: ToolUseBlock[];
  content: (TextBlock | ToolUseBlock)[];
  stopReason?: string;
}

const SUPPORT_API_VERSION = '2026-10-21';

export class ClaudeRequestError extends Error {
  constructor(
    readonly code: string,
    readonly status?: number,
    readonly requestId?: string,
  ) {
    super(code);
    this.name = 'ClaudeRequestError';
  }
}

export function normalizeVisionMime(mimeType: string): VisionMime | null {
  const base = (mimeType.split(';')[0] ?? '').trim().toLowerCase();
  if (base === 'image/jpg' || base === 'image/jpeg') return 'image/jpeg';
  if (base === 'image/png' || base === 'image/gif' || base === 'image/webp') return base;
  return null;
}

export function buildClaudeMessages(
  history: ChatTurn[],
  attachments: readonly ImageAttachment[] = [],
  allowPdf = false,
): ClaudeMessage[] {
  const messages: ClaudeMessage[] = [...history];
  const latest = history.at(-1);
  if (latest?.role === 'user') {
    const blocks: (ImageBlock | PdfBlock)[] = [];
    for (const attachment of attachments) {
      const mime = normalizeVisionMime(attachment.mimeType);
      if (mime) {
        blocks.push({
          type: 'image',
          source: { type: 'base64', media_type: mime, data: attachment.base64Data },
        });
      } else if (allowPdf && attachment.mimeType === 'application/pdf') {
        blocks.push({
          type: 'document',
          source: { type: 'base64', media_type: 'application/pdf', data: attachment.base64Data },
        });
      }
    }
    if (blocks.length) {
      messages[messages.length - 1] = {
        role: 'user',
        content: [...blocks, { type: 'text', text: latest.content || 'O contato enviou mídia.' }],
      };
    }
  }
  return messages;
}

function withCachedTools(tools?: ClaudeTool[]): ClaudeTool[] | undefined {
  if (!tools?.length) return undefined;
  return tools.map((tool, index) =>
    index === tools.length - 1 && !tool.cache_control
      ? { ...tool, cache_control: { type: 'ephemeral' } }
      : tool,
  );
}

async function createMessage(
  options: ClaudeOptions,
  system: string | SystemPromptParts,
  messages: ClaudeMessage[],
  tools?: ClaudeTool[],
): Promise<ClaudeResponse> {
  const stable = typeof system === 'string' ? system : system.staticPrompt;
  const dynamic = typeof system === 'string' ? '' : system.dynamicContext;
  const cachedTools = withCachedTools(tools);
  const startedAt = Date.now();
  const effort =
    options.effort &&
    /^claude-(?:opus-4-[5-9]|sonnet-4-6|(?:opus|sonnet|haiku|fable|mythos)-[5-9])(?:-|$)/.test(
      options.model,
    )
      ? options.effort
      : '';
  const outputConfig = {
    ...(effort ? { effort } : {}),
    ...(options.jsonSchema ? { format: { type: 'json_schema', schema: options.jsonSchema } } : {}),
  };
  let response: Response;
  try {
    response = await (options.request ?? fetch)('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal: options.signal,
      headers: {
        'content-type': 'application/json',
        'x-api-key': options.apiKey,
        'anthropic-version': options.apiVersion,
        ...(options.serverFallback ? { 'anthropic-beta': 'server-side-fallback-2026-07-01' } : {}),
      },
      body: JSON.stringify({
        model: options.model,
        max_tokens: options.maxTokens ?? 2000,
        ...(options.serverFallback ? { fallbacks: 'default' } : {}),
        system: [
          { type: 'text', text: stable, cache_control: { type: 'ephemeral' } },
          ...(dynamic.trim() ? [{ type: 'text', text: dynamic }] : []),
        ],
        ...(cachedTools ? { tools: cachedTools } : {}),
        ...(cachedTools && options.textOnly ? { tool_choice: { type: 'none' } } : {}),
        messages,
        ...(Object.keys(outputConfig).length ? { output_config: outputConfig } : {}),
      }),
    });
  } catch {
    throw new ClaudeRequestError(
      options.signal.aborted ? 'CLAUDE_TIMEOUT' : 'CLAUDE_NETWORK_ERROR',
    );
  }
  const header = response.headers.get('request-id') || '';
  const requestId = /^req_[A-Za-z0-9]{1,100}$/.test(header) ? header : undefined;
  if (!response.ok) {
    // Tipo e mensagem do erro da Anthropic (ex.: esquema grande demais); sem eles, um 400 não
    // diz o que mudar. A mensagem descreve o pedido, não traz a conversa do cliente.
    const failure = (await response.json().catch(() => null)) as {
      error?: { type?: unknown; message?: unknown };
    } | null;
    logWarn('CLAUDE_ERROR', {
      tenant_id: options.tenantId,
      channel: options.channel,
      duration_ms: Date.now() - startedAt,
      details: {
        http_status: response.status,
        request_id: requestId,
        error_type:
          typeof failure?.error?.type === 'string' ? failure.error.type.slice(0, 60) : undefined,
        error_message:
          typeof failure?.error?.message === 'string'
            ? failure.error.message.slice(0, 300)
            : undefined,
      },
    });
    throw new ClaudeRequestError('CLAUDE_HTTP_ERROR', response.status, requestId);
  }
  const data = (await response.json().catch(() => null)) as ClaudeResponse | null;
  if (!Array.isArray(data?.content))
    throw new ClaudeRequestError('CLAUDE_INVALID_RESPONSE', response.status, requestId);
  const usage = data.usage;
  if (usage) {
    logInfo('CLAUDE_USAGE', {
      tenant_id: options.tenantId,
      channel: options.channel,
      duration_ms: Date.now() - startedAt,
      details: {
        request_id: requestId,
        effort: options.effort,
        model: options.model,
        input: usage.input_tokens ?? 0,
        output: usage.output_tokens ?? 0,
        cache_write: usage.cache_creation_input_tokens ?? 0,
        cache_read: usage.cache_read_input_tokens ?? 0,
      },
    });
  }
  return data;
}

function getTextBlocks(content: (TextBlock | ToolUseBlock)[]): TextBlock[] {
  return content.filter(
    (block): block is TextBlock => block?.type === 'text' && typeof block.text === 'string',
  );
}

function getToolUseBlocks(content: (TextBlock | ToolUseBlock)[]): ToolUseBlock[] {
  return content.filter(
    (block): block is ToolUseBlock =>
      block?.type === 'tool_use' &&
      typeof block.id === 'string' &&
      typeof block.name === 'string' &&
      Boolean(block.input) &&
      typeof block.input === 'object' &&
      !Array.isArray(block.input),
  );
}

// Fluxo estruturado (texto + Tool Calling) usado pelo motor único de atendimento (Produção e Simulador).
export async function askClaudeTurn(
  env: Env,
  options: {
    mode: 'production' | 'simulation';
    channel: SupportedChannel;
    effort?: string;
    tenantId?: string;
    textOnly?: boolean;
    request?: ClaudeOptions['request'];
  },
  system: string | SystemPromptParts,
  messages: ClaudeMessage[],
  tools?: ClaudeTool[],
): Promise<ClaudeTurnResult> {
  const simulation = options.mode === 'simulation';
  const apiKey =
    (simulation
      ? env.ANTHROPIC_API_KEY || env.ANTHROPIC_SUPPORT_API_KEY
      : env.ANTHROPIC_API_KEY
    )?.trim() ?? '';
  if (simulation && !apiKey) throw new ClaudeRequestError('CLAUDE_SUPPORT_NOT_CONFIGURED');

  const result = await createMessage(
    {
      apiKey,
      model: simulation
        ? env.SUPPORT_SIMULATION_MODEL?.trim() || env.CLAUDE_MODEL || 'claude-haiku-5-5'
        : env.CLAUDE_MODEL,
      effort: options.effort ?? env.CLAUDE_EFFORT,
      tenantId: options.tenantId,
      apiVersion: simulation ? SUPPORT_API_VERSION : '2023-06-01',
      channel: simulation ? 'simulation' : options.channel,
      signal: AbortSignal.timeout(options.request ? 15_000 : 25_000),
      textOnly: options.textOnly,
      request: options.request,
    },
    system,
    messages,
    tools,
  );

  if (
    simulation &&
    result.stop_reason &&
    !['end_turn', 'stop_sequence', 'tool_use'].includes(result.stop_reason)
  ) {
    throw new ClaudeRequestError('CLAUDE_UNFINISHED_RESPONSE');
  }

  const content = (result.content ?? []).filter(
    (block): block is TextBlock | ToolUseBlock =>
      (block?.type === 'text' && typeof block.text === 'string') ||
      (block?.type === 'tool_use' &&
        typeof block.id === 'string' &&
        typeof block.name === 'string'),
  );
  return {
    text: getTextBlocks(content)
      .map((block) => block.text)
      .join('')
      .trim(),
    toolUses: getToolUseBlocks(content),
    content,
    stopReason: result.stop_reason,
  };
}

// Fluxo simples de texto e visão (follow-ups e chamadas diretas).
export async function askClaude(
  env: Env,
  system: string | SystemPromptParts,
  history: ChatTurn[],
  latestImage: ImageAttachment | null | undefined,
  request: ClaudeOptions['request'] | undefined,
  channel: SupportedChannel,
): Promise<string | null> {
  const messages = buildClaudeMessages(history, latestImage ? [latestImage] : []);
  const result = await createMessage(
    {
      apiKey: env.ANTHROPIC_API_KEY,
      model: env.CLAUDE_MODEL,
      effort: env.CLAUDE_EFFORT,
      apiVersion: '2023-06-01',
      channel,
      signal: AbortSignal.timeout(request ? 15_000 : 25_000),
      request,
    },
    system,
    messages,
  );
  return (
    getTextBlocks(result.content ?? [])
      .map((block) => block.text)
      .join('')
      .trim() || null
  );
}

export async function askAssistantClaude(
  env: Env,
  channel: 'support' | 'simulation',
  system: string | SystemPromptParts,
  history: ChatTurn[],
  attachment?: SimulationAttachment,
): Promise<string> {
  const apiKey = (env.ANTHROPIC_API_KEY || env.ANTHROPIC_SUPPORT_API_KEY)?.trim();
  if (!apiKey) throw new ClaudeRequestError('CLAUDE_SUPPORT_NOT_CONFIGURED');
  const options: ClaudeOptions = {
    apiKey,
    model:
      channel === 'simulation'
        ? env.SUPPORT_SIMULATION_MODEL?.trim() || env.CLAUDE_MODEL || 'claude-haiku-5-5'
        : env.SUPPORT_CLAUDE_MODEL?.trim() || env.CLAUDE_MODEL || 'claude-haiku-5-5',
    effort: channel === 'simulation' ? env.CLAUDE_EFFORT || 'low' : 'medium',
    apiVersion: SUPPORT_API_VERSION,
    signal: AbortSignal.timeout(25_000),
    channel,
  };
  const messages = buildClaudeMessages(
    history,
    channel === 'simulation' && attachment ? [attachment] : [],
    channel === 'simulation',
  );
  const result = await createMessage(options, system, messages);
  if (
    result.stop_reason &&
    result.stop_reason !== 'end_turn' &&
    result.stop_reason !== 'stop_sequence'
  ) {
    throw new ClaudeRequestError('CLAUDE_UNFINISHED_RESPONSE');
  }
  const text = getTextBlocks(result.content ?? [])
    .map((block) => block.text)
    .join('')
    .trim();
  if (!text) throw new ClaudeRequestError('CLAUDE_EMPTY_RESPONSE');
  return text;
}

/**
 * Pergunta com resposta em JSON que segue `schema` (structured outputs). Devolve o objeto já
 * convertido; quem chama valida o formato com o esquema Valibot do próprio domínio.
 */
export async function askClaudeJson(
  env: Env,
  options: {
    model: string;
    effort: string;
    schema: Record<string, unknown>;
    channel: 'onboarding';
    maxTokens?: number;
    request?: ClaudeOptions['request'];
  },
  system: string,
  messages: ClaudeMessage[],
): Promise<unknown> {
  const apiKey = (env.ANTHROPIC_API_KEY || env.ANTHROPIC_SUPPORT_API_KEY)?.trim();
  if (!apiKey) throw new ClaudeRequestError('CLAUDE_SUPPORT_NOT_CONFIGURED');
  const result = await createMessage(
    {
      apiKey,
      model: options.model,
      effort: options.effort,
      apiVersion: SUPPORT_API_VERSION,
      channel: options.channel,
      signal: AbortSignal.timeout(options.request ? 15_000 : 40_000),
      request: options.request,
      jsonSchema: options.schema,
      maxTokens: options.maxTokens ?? 4000,
      serverFallback: options.model.startsWith('claude-sonnet-5-5'),
    },
    system,
    messages,
  );
  if (result.stop_reason && result.stop_reason !== 'end_turn') {
    throw new ClaudeRequestError('CLAUDE_UNFINISHED_RESPONSE');
  }
  const text = getTextBlocks(result.content ?? [])
    .map((block) => block.text)
    .join('')
    .trim();
  if (!text) throw new ClaudeRequestError('CLAUDE_EMPTY_RESPONSE');
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ClaudeRequestError('CLAUDE_INVALID_RESPONSE');
  }
}
