import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildAssistantToolRegistry } from '../../application/tool-registry';
import { VllmAssistantLlmProvider } from './vllm-llm-provider';

describe('VllmAssistantLlmProvider', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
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

    const provider = new VllmAssistantLlmProvider({
      model: 'test-model',
      baseUrl: 'http://localhost:8000/v1',
      timeoutMs: 1_000,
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

  it('returns plain assistant content as a text reply', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            choices: [{ message: { content: 'اذكر اسم العيادة والمدينة.' } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    );

    const provider = new VllmAssistantLlmProvider({
      model: 'test-model',
      baseUrl: 'http://localhost:8000/v1',
      timeoutMs: 1_000,
    });

    await expect(
      provider.completePlan({
        userMessage: 'ما البيانات المطلوبة؟',
        systemPrompt: 'system',
        tools: buildAssistantToolRegistry().list(),
        languageHint: 'ar',
      }),
    ).resolves.toEqual({
      reply: 'اذكر اسم العيادة والمدينة.',
      actions: [],
    });
  });
});
