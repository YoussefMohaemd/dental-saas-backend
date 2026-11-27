import { describe, expect, it, vi } from 'vitest';

import { isRateLimitError, isStructuredOutputError } from '../../application/assistant-service';
import { ApplicationError } from '../../../../shared/application/errors/application-error';
import { GeminiAssistantLlmProvider } from './gemini-llm-provider';

describe('GeminiAssistantLlmProvider', () => {
  it('enforces timeout even if upstream never resolves', async () => {
    vi.useFakeTimers();
    try {
      const provider = new GeminiAssistantLlmProvider({
        apiKey: 'test-key',
        model: 'gemini-test',
        timeoutMs: 100,
        client: {
          models: {
            generateContent: vi.fn().mockImplementation(
              () => new Promise(() => undefined),
            ),
          },
        },
      });

      let settled: 'pending' | 'resolved' | 'rejected' = 'pending';
      let capturedError: unknown;
      void provider
        .completePlan({
          userMessage: 'hello',
          systemPrompt: 'system',
          tools: [],
          languageHint: 'en',
        })
        .then(() => {
          settled = 'resolved';
        })
        .catch((error: unknown) => {
          settled = 'rejected';
          capturedError = error;
        });

      await vi.advanceTimersByTimeAsync(101);

      expect(settled).toBe('rejected');
      expect(capturedError).toBeInstanceOf(ApplicationError);
      expect(capturedError).toMatchObject({ statusCode: 504 });
    } finally {
      vi.useRealTimers();
    }
  });

  it('maps Gemini text and function calls to an assistant plan', async () => {
    const generateContent = vi.fn().mockResolvedValue({
      text: 'ok',
      functionCalls: [{ name: 'search_patients', args: { search: 'يوسف' } }],
    });
    const provider = new GeminiAssistantLlmProvider({
      apiKey: 'test-key',
      model: 'gemini-test',
      timeoutMs: 1_000,
      client: { models: { generateContent } },
    });

    await expect(
      provider.completePlan({
        userMessage: 'ابحث عن يوسف',
        systemPrompt: 'You are a dental assistant.',
        tools: [],
        languageHint: 'ar',
      }),
    ).resolves.toEqual({
      reply: 'ok',
      actions: [
        {
          id: 'a1',
          tool: 'search_patients',
          arguments: { search: 'يوسف' },
          dependsOn: [],
        },
      ],
    });

    expect(generateContent).toHaveBeenCalledOnce();
  });

  it('passes tool schemas and argument hints to Gemini declarations', async () => {
    const generateContent = vi.fn().mockResolvedValue({
      text: 'ok',
      functionCalls: [],
    });
    const provider = new GeminiAssistantLlmProvider({
      apiKey: 'test-key',
      model: 'gemini-test',
      timeoutMs: 1_000,
      client: { models: { generateContent } },
    });
    const tool = {
      name: 'update_patient',
      description: 'Update a patient',
      argumentsHint: '{"patientId"?: string, "patientName"?: string}',
      parameters: {
        type: 'object' as const,
        properties: {
          patientId: { type: 'string' },
          patientName: { type: 'string' },
        },
        additionalProperties: false,
      },
      operationType: 'write' as const,
      requiredCapabilities: [],
      capabilityMatchMode: 'all' as const,
      requiresConfirmation: true,
      timeoutMs: 20_000,
      auditMetadata: { domain: 'patients', action: 'update' },
    };

    await provider.completePlan({
      userMessage: 'update Omar',
      systemPrompt: 'Use tools when needed.',
      tools: [tool],
      languageHint: 'en',
    });

    const request = generateContent.mock.calls[0]?.[0] as {
      config?: {
        tools?: Array<{
          functionDeclarations?: Array<{
            description?: string;
            parametersJsonSchema?: unknown;
          }>;
        }>;
      };
    };
    const declaration = request.config?.tools?.[0]?.functionDeclarations?.[0];
    expect(declaration?.description).toContain(tool.argumentsHint);
    expect(declaration?.parametersJsonSchema).toEqual(tool.parameters);
    expect(request.config).toMatchObject({ maxOutputTokens: 1024 });
  });

  it('replays prior model parts and appends functionResponse parts in order', async () => {
    const generateContent = vi.fn().mockResolvedValue({
      text: 'ok',
      functionCalls: [],
      candidates: [{ content: { parts: [{ text: 'ok' }] } }],
    });
    const provider = new GeminiAssistantLlmProvider({
      apiKey: 'test-key',
      model: 'gemini-test',
      timeoutMs: 1_000,
      client: { models: { generateContent } },
    });

    await provider.completePlan({
      userMessage: 'continue',
      systemPrompt: 'Use tools.',
      tools: [],
      languageHint: 'en',
      toolTurns: [
        {
          calls: [
            {
              id: 'a1',
              tool: 'search_orders',
              arguments: { patientName: 'seif' },
              dependsOn: [],
            },
          ],
          providerState: [{ functionCall: { name: 'search_orders', args: { patientName: 'seif' } } }],
          results: [
            {
              actionId: 'a1',
              tool: 'search_orders',
              ok: true,
              payload: { items: [{ id: 'o1' }] },
            },
          ],
        },
      ],
    });

    const request = generateContent.mock.calls[0]?.[0] as { contents?: Array<{ role: string; parts: unknown[] }> };
    expect(request.contents?.[0]?.role).toBe('model');
    expect(request.contents?.[1]?.role).toBe('user');
    expect(request.contents?.[1]?.parts?.[0]).toEqual(
      expect.objectContaining({
        functionResponse: expect.objectContaining({
          name: 'search_orders',
        }),
      }),
    );
  });

  it('omits toolTurns when they are empty', async () => {
    const generateContent = vi.fn().mockResolvedValue({
      text: 'ok',
      functionCalls: [],
    });
    const provider = new GeminiAssistantLlmProvider({
      apiKey: 'test-key',
      model: 'gemini-test',
      timeoutMs: 1_000,
      client: { models: { generateContent } },
    });

    await provider.completePlan({
      userMessage: 'hello',
      systemPrompt: 'system',
      tools: [],
      languageHint: 'en',
      toolTurns: [],
    });

    const request = generateContent.mock.calls[0]?.[0] as { contents?: Array<{ role: string }> };
    expect(request.contents).toHaveLength(1);
    expect(request.contents?.[0]?.role).toBe('user');
  });

  it('parses a planner JSON object from Gemini text when no function calls are returned', async () => {
    const generateContent = vi.fn().mockResolvedValue({
      text: JSON.stringify({
        reply: 'I found the company information.',
        actions: [
          {
            id: 'act_get_company_info',
            tool: 'get_company_info',
            arguments: {},
            dependsOn: [],
          },
        ],
      }),
      functionCalls: [],
    });
    const provider = new GeminiAssistantLlmProvider({
      apiKey: 'test-key',
      model: 'gemini-test',
      timeoutMs: 1_000,
      client: { models: { generateContent } },
    });

    await expect(
      provider.completePlan({
        userMessage: 'Tell me about the company',
        systemPrompt: 'Use function calling.',
        tools: [],
        languageHint: 'en',
      }),
    ).resolves.toEqual({
      reply: 'I found the company information.',
      actions: [
        {
          id: 'act_get_company_info',
          tool: 'get_company_info',
          arguments: {},
          dependsOn: [],
        },
      ],
    });
  });

  it('returns plain Gemini text as a reply when no function calls are returned', async () => {
    const provider = new GeminiAssistantLlmProvider({
      apiKey: 'test-key',
      model: 'gemini-test',
      timeoutMs: 1_000,
      client: {
        models: {
          generateContent: vi.fn().mockResolvedValue({
            text: 'Hello, how can I help?',
            functionCalls: [],
          }),
        },
      },
    });

    await expect(
      provider.completePlan({
        userMessage: 'hello',
        systemPrompt: 'Answer normally when no tool is needed.',
        tools: [],
        languageHint: 'en',
      }),
    ).resolves.toEqual({
      reply: 'Hello, how can I help?',
      actions: [],
    });
  });

  it('rejects malformed Gemini planner JSON as a structured-output error', async () => {
    const provider = new GeminiAssistantLlmProvider({
      apiKey: 'test-key',
      model: 'gemini-test',
      timeoutMs: 1_000,
      client: {
        models: {
          generateContent: vi.fn().mockResolvedValue({
            text: '{"reply":"ok","actions":[{"tool":"get_company_info","arguments":"wrong"}]}',
            functionCalls: [],
          }),
        },
      },
    });

    const error = await provider
      .completePlan({
        userMessage: 'Tell me about the company',
        systemPrompt: 'Use function calling.',
        tools: [],
        languageHint: 'en',
      })
      .catch((value: unknown) => value);

    expect(error).toBeInstanceOf(ApplicationError);
    expect(isStructuredOutputError(error)).toBe(true);
  });

  it('maps a Gemini rate-limit response to a recognizable application error', async () => {
    const provider = new GeminiAssistantLlmProvider({
      apiKey: 'test-key',
      model: 'gemini-test',
      timeoutMs: 1_000,
      client: {
        models: {
          generateContent: vi.fn().mockRejectedValue({ status: 429, message: 'Too many requests' }),
        },
      },
    });

    const error = await provider
      .completePlan({
        userMessage: 'hello',
        systemPrompt: 'system',
        tools: [],
        languageHint: 'en',
      })
      .catch((value: unknown) => value);

    expect(error).toBeInstanceOf(ApplicationError);
    expect(isRateLimitError(error)).toBe(true);
  });

  it('maps an empty Gemini candidate to the structured-output error convention', async () => {
    const provider = new GeminiAssistantLlmProvider({
      apiKey: 'test-key',
      model: 'gemini-test',
      timeoutMs: 1_000,
      client: {
        models: {
          generateContent: vi.fn().mockResolvedValue({ text: '', functionCalls: [] }),
        },
      },
    });

    const error = await provider
      .completePlan({
        userMessage: 'hello',
        systemPrompt: 'system',
        tools: [],
        languageHint: 'en',
      })
      .catch((value: unknown) => value);

    expect(error).toBeInstanceOf(ApplicationError);
    expect(isStructuredOutputError(error)).toBe(true);
  });
});
