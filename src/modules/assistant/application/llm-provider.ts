import { type AssistantPlanAction, type AssistantToolDefinition } from '../domain/assistant.types';

export interface AssistantToolTurn {
  calls: AssistantPlanAction[];
  results: Array<{
    actionId: string;
    tool: string;
    ok: boolean;
    payload: unknown;
  }>;
  providerState?: unknown;
}

export interface AssistantLlmCompletionRequest {
  userMessage: string;
  history?: Array<{ role: 'user' | 'assistant'; content: string }> | undefined;
  toolTurns?: AssistantToolTurn[] | undefined;
  systemPrompt: string;
  tools: AssistantToolDefinition[];
  languageHint: 'ar' | 'en' | 'mixed';
  signal?: AbortSignal;
}

export interface AssistantLlmCompletionResult {
  reply: string;
  actions: AssistantPlanAction[];
  providerState?: unknown;
}

export interface AssistantLlmProvider {
  name: 'mock' | 'vllm' | 'groq' | 'gemini' | 'cloudflare';
  model?: string;
  completePlan(request: AssistantLlmCompletionRequest): Promise<AssistantLlmCompletionResult>;
}
