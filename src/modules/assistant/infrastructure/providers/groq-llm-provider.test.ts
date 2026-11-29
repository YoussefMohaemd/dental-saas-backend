import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildAssistantToolRegistry } from '../../application/tool-registry';
import { GroqAssistantLlmProvider } from './groq-llm-provider';

describe('GroqAssistantLlmProvider', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uses native tools without json response_format when tools are present', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({ reply: 'Here are the overdue orders.', actions: [] }),
              },
            },
          ],
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const provider = new GroqAssistantLlmProvider({
      model: 'test-model',
      timeoutMs: 1_000,
      apiKey: 'test-key',
    });
    const tools = buildAssistantToolRegistry().list();

    const result = await provider.completePlan({
      userMessage: 'show overdue orders',
      systemPrompt: 'You are Dental SaaS assistant.',
      tools,
      languageHint: 'en',
    });

    expect(result).toEqual({
      reply: 'Here are the overdue orders.',
      actions: [],
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.groq.com/openai/v1/chat/completions');

    const body = JSON.parse(init.body as string) as {
      response_format?: unknown;
      tools?: unknown;
      max_completion_tokens?: number;
      parallel_tool_calls?: boolean;
      messages: Array<{ role: string; content: string }>;
    };

    expect(body.max_completion_tokens).toBeLessThanOrEqual(1000);
    expect(Array.isArray(body.tools)).toBe(true);
    expect((body.tools as Array<{ function?: { name?: string } }>).length).toBeGreaterThan(0);
    expect((body.tools as Array<{ function?: { name?: string } }>)[0]?.function?.name).toBe(
      'search_orders',
    );
    expect(body).not.toHaveProperty('response_format');
    expect(body.parallel_tool_calls).toBe(true);
    expect(body.messages[0]?.content).toContain('search_orders');
    expect(body.messages[0]?.content).toContain('Search orders by filters and keywords');
    expect(body.messages[0]?.content).toContain('"status"?: string[]');
  });

  it('sends the clinic search argument schema to the model', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ reply: 'Done', actions: [] }) } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const provider = new GroqAssistantLlmProvider({
      model: 'test-model',
      timeoutMs: 1_000,
      apiKey: 'test-key',
    });

    await provider.completePlan({
      userMessage: 'Search clinics for Dental Care Clinic 7',
      systemPrompt: 'You are Dental SaaS assistant.',
      tools: buildAssistantToolRegistry().list(),
      languageHint: 'en',
    });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as {
      tools: Array<{
        function?: {
          name?: string;
          parameters?: { properties?: Record<string, unknown> };
        };
      }>;
    };
    const clinicTool = body.tools.find((tool) => tool.function?.name === 'search_clinics');

    expect(clinicTool?.function?.parameters?.properties).toHaveProperty('search');
  });

  it('uses json response_format when no tools are provided', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({ reply: 'hello', actions: [] }),
              },
            },
          ],
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const provider = new GroqAssistantLlmProvider({
      model: 'test-model',
      timeoutMs: 1_000,
      apiKey: 'test-key',
    });

    await provider.completePlan({
      userMessage: 'hello',
      systemPrompt: 'You are assistant.',
      tools: [],
      languageHint: 'en',
    });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as {
      response_format?: unknown;
      tools?: unknown;
    };

    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(body).not.toHaveProperty('tools');
  });

  it('treats plain assistant content as a text reply when tools are available', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: 'اذكر اسم العيادة والمدينة والعنوان.' } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const provider = new GroqAssistantLlmProvider({
      model: 'test-model',
      timeoutMs: 1_000,
      apiKey: 'test-key',
    });

    const result = await provider.completePlan({
      userMessage: 'ما البيانات المطلوبة لإنشاء عيادة؟',
      systemPrompt: 'You are Dental SaaS assistant.',
      tools: buildAssistantToolRegistry().list(),
      languageHint: 'ar',
    });

    expect(result).toEqual({
      reply: 'اذكر اسم العيادة والمدينة والعنوان.',
      actions: [],
    });
  });

  it('retries once without history when groq returns 400 and history is present', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: { message: 'bad request with history' },
          }),
          {
            status: 400,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({ reply: 'Recovered', actions: [] }),
                },
              },
            ],
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    const provider = new GroqAssistantLlmProvider({
      model: 'test-model',
      timeoutMs: 1_000,
      apiKey: 'test-key',
    });

    const result = await provider.completePlan({
      userMessage: 'hello',
      history: [{ role: 'assistant', content: 'previous context' }],
      systemPrompt: 'You are assistant',
      tools: [],
      languageHint: 'en',
    });

    expect(result.reply).toBe('Recovered');
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const firstBody = JSON.parse(fetchMock.mock.calls[0]?.[1]?.body as string) as {
      messages: Array<{ role: string; content: string }>;
    };
    const secondBody = JSON.parse(fetchMock.mock.calls[1]?.[1]?.body as string) as {
      messages: Array<{ role: string; content: string }>;
    };

    expect(firstBody.messages.some((message) => message.role === 'assistant')).toBe(true);
    expect(secondBody.messages.some((message) => message.role === 'assistant')).toBe(false);
  });

  it('maps tool turns to assistant tool_calls followed by tool messages', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ reply: 'ok', actions: [] }) } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const provider = new GroqAssistantLlmProvider({
      model: 'test-model',
      timeoutMs: 1_000,
      apiKey: 'test-key',
    });

    await provider.completePlan({
      userMessage: 'next',
      systemPrompt: 'system',
      tools: buildAssistantToolRegistry().list(),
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

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as {
      messages: Array<{ role: string; tool_calls?: unknown[]; tool_call_id?: string }>;
    };
    expect(body.messages.some((message) => message.role === 'assistant' && Array.isArray(message.tool_calls))).toBe(true);
    expect(body.messages.some((message) => message.role === 'tool' && typeof message.tool_call_id === 'string')).toBe(true);
  });
});
