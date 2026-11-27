import { type ActionPlanner } from './action-planner';
import { type AssistantActionExecutor, type AssistantActionExecutionSummary } from './assistant-action-executor';
import { type AssistantLlmCompletionRequest, type AssistantLlmCompletionResult } from './llm-provider';
import { type PermissionGuard } from './permission-guard';
import { compactToolResult } from './tool-result-compactor';
import { type AssistantToolRegistry } from './tool-registry';

import { type AssistantPlanAction } from '../domain/assistant.types';
import { type AssistantPrincipalContext } from './assistant-service';
import { resolveRoleCapabilities } from '../../auth/application/authorization-policy';

interface AgentLoopInput {
  content: string;
  history: AssistantLlmCompletionRequest['history'];
  principal: AssistantPrincipalContext;
  maxRounds: number;
}

interface AgentLoopDependencies {
  completeRound: (input: {
    content: string;
    history: AssistantLlmCompletionRequest['history'];
    toolTurns: NonNullable<AssistantLlmCompletionRequest['toolTurns']>;
    round: number;
  }) => Promise<AssistantLlmCompletionResult>;
  actionPlanner: ActionPlanner;
  toolRegistry: AssistantToolRegistry;
  permissionGuard: PermissionGuard;
  actionExecutor: AssistantActionExecutor;
}

export async function runAgentLoop(
  input: AgentLoopInput,
  deps: AgentLoopDependencies,
): Promise<{
  reply: string;
  executions: AssistantActionExecutionSummary[];
  pendingDrafts: AssistantPlanAction[];
  rounds: number;
  calls: Array<{ round: number; plan: AssistantPlanAction[]; latencyMs: number }>;
}> {
  const toolTurns: NonNullable<AssistantLlmCompletionRequest['toolTurns']> = [];
  const effectiveCapabilities = new Set(resolveRoleCapabilities(input.principal.roles));
  const executions: AssistantActionExecutionSummary[] = [];
  const pendingDrafts: AssistantPlanAction[] = [];
  const calls: Array<{ round: number; plan: AssistantPlanAction[]; latencyMs: number }> = [];
  const successfulReadFingerprints = new Set<string>();
  let lastReply = '';

  for (let round = 1; round <= input.maxRounds; round += 1) {
    const startedAt = Date.now();
    const completion = await deps.completeRound({
      content: input.content,
      history: input.history,
      toolTurns,
      round,
    });
    lastReply = completion.reply;
    const plannedActions = deps.actionPlanner.validatePlan({
      intent: completion.actions.length > 1 ? 'multiple_actions' : 'single_action',
      actions: completion.actions,
    }).actions;
    const normalizedActions = plannedActions.map((action) => ({
      ...action,
      arguments: normalizeModelToolArguments(action.arguments),
    }));
    calls.push({ round, plan: normalizedActions, latencyMs: Date.now() - startedAt });

    const toolByActionId = new Map<string, ReturnType<AssistantToolRegistry['get']>>();
    for (const action of normalizedActions) {
      const tool = deps.toolRegistry.get(action.tool);
      toolByActionId.set(action.id, tool);
      deps.permissionGuard.assertCapabilities(
        effectiveCapabilities,
        tool.requiredCapabilities,
        tool.capabilityMatchMode,
      );
    }

    const writeActions = normalizedActions.filter(
      (action) => toolByActionId.get(action.id)?.operationType === 'write',
    );
    if (writeActions.length > 1) {
      throw new Error('Only one write action is allowed per assistant message');
    }

    const readActions = normalizedActions.filter(
      (action) => toolByActionId.get(action.id)?.operationType === 'read',
    );
    if (
      readActions.length === normalizedActions.length &&
      readActions.length > 0 &&
      readActions.every((action) => successfulReadFingerprints.has(actionFingerprint(action)))
    ) {
      return { reply: lastReply, executions, pendingDrafts, rounds: round, calls };
    }

    const roundExecutions = await deps.actionExecutor.executeReadActions(
      normalizedActions,
      toolByActionId,
      {
        scope: input.principal.scope,
        tenantId: input.principal.tenantId,
      },
    );
    executions.push(...roundExecutions);
    for (const execution of roundExecutions) {
      if (execution.status === 'executed') {
        const action = normalizedActions.find((candidate) => candidate.id === execution.actionId);
        if (action) {
          successfulReadFingerprints.add(actionFingerprint(action));
        }
      }
    }

    const [writeAction] = writeActions;
    if (writeAction) {
      const normalizedPayload = await deps.actionExecutor.validateWriteActionDraft({
        toolName: writeAction.tool,
        payload: writeAction.arguments,
        context: {
          scope: input.principal.scope,
          tenantId: input.principal.tenantId,
        },
      });
      pendingDrafts.push({
        ...writeAction,
        arguments: normalizedPayload,
      });
      return { reply: lastReply, executions, pendingDrafts, rounds: round, calls };
    }

    if (normalizedActions.length === 0) {
      return { reply: lastReply, executions, pendingDrafts, rounds: round, calls };
    }

    toolTurns.push({
      calls: normalizedActions,
      results: roundExecutions.map((execution) => ({
        actionId: execution.actionId,
        tool: execution.tool,
        ok: execution.status === 'executed',
        payload:
          execution.status === 'executed'
            ? compactToolResult(execution.tool, execution.result)
            : {
                message: execution.error ?? 'Tool execution failed',
              },
      })),
      ...(completion.providerState !== undefined ? { providerState: completion.providerState } : {}),
    });
  }

  return {
    reply: `تعذر إكمال الطلب${lastReply ? `\n\n${lastReply}` : ''}`,
    executions,
    pendingDrafts,
    rounds: input.maxRounds,
    calls,
  };
}

function normalizeModelToolArguments(value: Record<string, unknown>): Record<string, unknown> {
  if (!('dependsOn' in value)) {
    return value;
  }

  const normalized = { ...value };
  delete normalized.dependsOn;
  return normalized;
}

function actionFingerprint(action: AssistantPlanAction): string {
  return JSON.stringify([action.tool, sortValue(action.arguments)]);
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortValue);
  }
  if (!value || typeof value !== 'object') {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => [key, sortValue(item)]),
  );
}
