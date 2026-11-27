import { type AssistantLlmProvider } from '../../application/llm-provider';
import { GroqAssistantLlmProvider } from './groq-llm-provider';
import { GeminiAssistantLlmProvider } from './gemini-llm-provider';
import { MockAssistantLlmProvider } from './mock-llm-provider';
import { VllmAssistantLlmProvider } from './vllm-llm-provider';
import { CloudflareAssistantLlmProvider } from './cloudflare-llm-provider';

export interface AssistantLlmProviderConfig {
  provider: 'mock' | 'vllm' | 'groq' | 'gemini' | 'cloudflare';
  model: string;
  timeoutMs: number;
  vllmBaseUrl: string;
  vllmApiKey: string | undefined;
  groqApiKey: string | undefined;
  groqBaseUrl: string | undefined;
  groqMaxCompletionTokens?: number;
  maxOutputTokens?: number;
  geminiThinkingBudget?: number;
  geminiApiKey?: string | undefined;
  cloudflareAccountId?: string | undefined;
  cloudflareApiToken?: string | undefined;
  plannerPromptVersion: string;
}

export function createAssistantLlmProvider(
  config: AssistantLlmProviderConfig,
): AssistantLlmProvider {
  if (config.provider === 'mock') {
    return new MockAssistantLlmProvider();
  }

  if (config.provider === 'vllm') {
    return new VllmAssistantLlmProvider({
      model: config.model,
      baseUrl: config.vllmBaseUrl,
      ...(config.vllmApiKey ? { apiKey: config.vllmApiKey } : {}),
      timeoutMs: config.timeoutMs,
      ...(config.maxOutputTokens !== undefined
        ? { maxOutputTokens: config.maxOutputTokens }
        : {}),
    });
  }


  if (config.provider === 'groq') {
    if (!config.groqApiKey) {
      throw new Error('Groq provider requires AI_ASSISTANT_GROQ_API_KEY');
    }

    return new GroqAssistantLlmProvider({
      model: config.model,
      timeoutMs: config.timeoutMs,
      apiKey: config.groqApiKey,
      ...(config.maxOutputTokens !== undefined
        ? { maxCompletionTokens: config.maxOutputTokens }
        : config.groqMaxCompletionTokens !== undefined
          ? { maxCompletionTokens: config.groqMaxCompletionTokens }
        : {}),
      ...(config.groqBaseUrl ? { baseUrl: config.groqBaseUrl } : {}),
    });
  }

  if (config.provider === 'gemini') {
    if (!config.geminiApiKey) {
      throw new Error('Gemini provider requires AI_ASSISTANT_GEMINI_API_KEY');
    }

    return new GeminiAssistantLlmProvider({
      model: config.model,
      timeoutMs: config.timeoutMs,
      apiKey: config.geminiApiKey,
      ...(config.maxOutputTokens !== undefined
        ? { maxOutputTokens: config.maxOutputTokens }
        : {}),
      ...(config.geminiThinkingBudget !== undefined
        ? { thinkingBudget: config.geminiThinkingBudget }
        : {}),
    });
  }

  if (config.provider === 'cloudflare') {
    if (!config.cloudflareAccountId) {
      throw new Error('Cloudflare provider requires CLOUDFLARE_ACCOUNT_ID');
    }
    if (!config.cloudflareApiToken) {
      throw new Error('Cloudflare provider requires CLOUDFLARE_AI_API_TOKEN');
    }
    return new CloudflareAssistantLlmProvider({
      accountId: config.cloudflareAccountId,
      apiToken: config.cloudflareApiToken,
      model: config.model,
      timeoutMs: config.timeoutMs,
      ...(config.maxOutputTokens !== undefined
        ? { maxOutputTokens: config.maxOutputTokens }
        : {}),
    });
  }

  throw new Error('Unsupported assistant LLM provider');
}
