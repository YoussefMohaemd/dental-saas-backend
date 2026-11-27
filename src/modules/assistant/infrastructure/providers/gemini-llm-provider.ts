import {
  GoogleGenAI,
  type FunctionDeclaration,
  type GenerateContentParameters,
  type GenerateContentResponse,
} from '@google/genai';

import {
  APPLICATION_ERROR_CODES,
  ApplicationError,
} from '../../../../shared/application/errors/application-error';
import {
  type AssistantLlmCompletionRequest,
  type AssistantLlmCompletionResult,
  type AssistantLlmProvider,
} from '../../application/llm-provider';

interface GeminiClient {
  models: {
    generateContent: (parameters: GenerateContentParameters) => Promise<GenerateContentResponse>;
  };
}

interface GeminiProviderOptions {
  apiKey: string;
  model: string;
  timeoutMs: number;
  maxOutputTokens?: number;
  thinkingBudget?: number;
  client?: GeminiClient;
}

export class GeminiAssistantLlmProvider implements AssistantLlmProvider {
  public readonly name = 'gemini' as const;
  public readonly model: string;

  private readonly client: GeminiClient;

  public constructor(private readonly options: GeminiProviderOptions) {
    this.model = options.model;
    this.client =
      options.client ??
      new GoogleGenAI({
        apiKey: options.apiKey,
      });
  }

  public async completePlan(
    request: AssistantLlmCompletionRequest,
  ): Promise<AssistantLlmCompletionResult> {
    if (!this.options.apiKey) {
      throw new ApplicationError({
        message: 'Gemini provider is missing API key',
        statusCode: 500,
        code: APPLICATION_ERROR_CODES.INTERNAL_ERROR,
      });
    }

    const abortController = new AbortController();
    const signal = request.signal
      ? AbortSignal.any([request.signal, abortController.signal])
      : abortController.signal;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeout = setTimeout(() => {
        abortController.abort();
        reject(
          new ApplicationError({
            message: 'Assistant model request timed out',
            statusCode: 504,
            code: APPLICATION_ERROR_CODES.INTERNAL_ERROR,
            expose: true,
          }),
        );
      }, this.options.timeoutMs);
    });

    try {
      const response = await Promise.race([
        this.client.models.generateContent({
          model: this.options.model,
          contents: buildGeminiContents(request),
          config: {
            systemInstruction: request.systemPrompt,
            temperature: 0,
            thinkingConfig: {
              thinkingBudget: this.options.thinkingBudget ?? 512,
            },
            maxOutputTokens: this.options.maxOutputTokens ?? 1024,
            abortSignal: signal,
            ...(request.tools.length > 0
              ? {
                  tools: [
                    {
                      functionDeclarations: request.tools.map(toGeminiFunctionDeclaration),
                    },
                  ],
                }
              : {}),
          },
        }),
        timeoutPromise,
      ]);

      return parseGeminiResponse(response);
    } catch (error) {
      if (error instanceof ApplicationError) {
        throw error;
      }

      if (isAbortError(error)) {
        throw new ApplicationError({
          message: 'Assistant model request timed out',
          statusCode: 504,
          code: APPLICATION_ERROR_CODES.INTERNAL_ERROR,
          expose: true,
        });
      }

      const upstreamStatus = getUpstreamStatus(error);
      if (upstreamStatus === 429) {
        throw new ApplicationError({
          message: 'Gemini provider rate limit exceeded',
          statusCode: 429,
          code: APPLICATION_ERROR_CODES.INTERNAL_ERROR,
          expose: true,
          details: { status: 429 },
        });
      }

      throw new ApplicationError({
        message: 'Gemini completion request failed',
        statusCode: 502,
        code: APPLICATION_ERROR_CODES.INTERNAL_ERROR,
        details: {
          ...(upstreamStatus !== undefined ? { status: upstreamStatus } : {}),
          cause: error instanceof Error ? error.message : String(error),
        },
      });
    } finally {
      if (timeout) {
        clearTimeout(timeout);
      }
    }
  }
}

function toGeminiFunctionDeclaration(
  tool: AssistantLlmCompletionRequest['tools'][number],
): FunctionDeclaration {
  return {
    name: tool.name,
    description: `${tool.description}\nArguments: ${tool.argumentsHint}`,
    parametersJsonSchema: tool.parameters ?? {
      type: 'object',
      additionalProperties: true,
    },
  };
}

function parseGeminiResponse(response: GenerateContentResponse): AssistantLlmCompletionResult {
  const functionCalls = response.functionCalls ?? [];
  const reply = response.text?.trim() ?? '';
  const providerState = extractProviderState(response);

  if (!reply && functionCalls.length === 0) {
    throw new ApplicationError({
      message: 'Gemini did not return assistant content',
      statusCode: 502,
      code: APPLICATION_ERROR_CODES.INTERNAL_ERROR,
      expose: true,
    });
  }

  if (functionCalls.length === 0) {
    return parseGeminiTextPlan(reply, providerState);
  }

  return {
    reply: reply || 'Assistant planned tool execution.',
    actions: functionCalls.map((call, index) => {
      if (!call.name) {
        throw new ApplicationError({
          message: 'Gemini returned a function call without a name',
          statusCode: 502,
          code: APPLICATION_ERROR_CODES.INTERNAL_ERROR,
          expose: true,
        });
      }

      return {
        id: `a${index + 1}`,
        tool: call.name,
        arguments: call.args ?? {},
        dependsOn: [],
      };
    }),
    ...(providerState !== undefined ? { providerState } : {}),
  };
}

function parseGeminiTextPlan(
  text: string,
  providerState?: unknown,
): AssistantLlmCompletionResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    return {
      reply: text,
      actions: [],
      ...(providerState !== undefined ? { providerState } : {}),
    };
  }

  if (!isRecord(parsed) || typeof parsed.reply !== 'string' || !Array.isArray(parsed.actions)) {
    throw invalidGeminiPlanError();
  }

  return {
    reply: parsed.reply.trim(),
    actions: parsed.actions.map((action, index) => parseGeminiTextAction(action, index)),
    ...(providerState !== undefined ? { providerState } : {}),
  };
}

function parseGeminiTextAction(
  value: unknown,
  index: number,
): AssistantLlmCompletionResult['actions'][number] {
  if (!isRecord(value)) {
    throw invalidGeminiPlanError();
  }

  const id = value.id;
  const tool = value.tool;
  const argumentsValue = value.arguments;
  const dependsOn = value.dependsOn;
  if (
    (id !== undefined && (typeof id !== 'string' || id.trim().length === 0)) ||
    typeof tool !== 'string' ||
    tool.trim().length === 0 ||
    !isRecord(argumentsValue) ||
    !Array.isArray(dependsOn) ||
    dependsOn.some((dependency) => typeof dependency !== 'string')
  ) {
    throw invalidGeminiPlanError();
  }

  return {
    id: typeof id === 'string' ? id : `a${index + 1}`,
    tool,
    arguments: argumentsValue,
    dependsOn,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function invalidGeminiPlanError(): ApplicationError {
  return new ApplicationError({
    message: 'Gemini returned an invalid JSON object',
    statusCode: 502,
    code: APPLICATION_ERROR_CODES.INTERNAL_ERROR,
    expose: true,
  });
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

function getUpstreamStatus(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') {
    return undefined;
  }

  const status =
    (error as { status?: unknown; statusCode?: unknown }).status ??
    (error as { statusCode?: unknown }).statusCode;
  return typeof status === 'number' ? status : undefined;
}

function buildGeminiContents(
  request: AssistantLlmCompletionRequest,
): Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> {
  const contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> = [
    ...(request.history ?? []).map((message) => ({
      role: message.role === 'assistant' ? ('model' as const) : ('user' as const),
      parts: [{ text: message.content }],
    })),
  ];

  for (const toolTurn of request.toolTurns ?? []) {
    const replayedParts = toGeminiParts(toolTurn.providerState);
    if (replayedParts.length > 0) {
      contents.push({ role: 'model', parts: replayedParts });
    } else if (toolTurn.calls.length > 0) {
      contents.push({
        role: 'model',
        parts: toolTurn.calls.map((call) => ({
          functionCall: { name: call.tool, args: call.arguments },
        })),
      });
    }

    if (toolTurn.results.length > 0) {
      contents.push({
        role: 'user',
        parts: toolTurn.results.map((result) => ({
          functionResponse: {
            name: result.tool,
            response: {
              actionId: result.actionId,
              ok: result.ok,
              payload: result.payload,
            },
          },
        })),
      });
    }
  }

  contents.push({
    role: 'user',
    parts: [{ text: request.userMessage }],
  });
  return contents;
}

function toGeminiParts(value: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter(
    (part): part is Record<string, unknown> =>
      part !== null && typeof part === 'object' && !Array.isArray(part),
  );
}

function extractProviderState(response: GenerateContentResponse): unknown {
  const candidates = (response as unknown as { candidates?: Array<{ content?: { parts?: unknown } }> })
    .candidates;
  return candidates?.[0]?.content?.parts;
}
