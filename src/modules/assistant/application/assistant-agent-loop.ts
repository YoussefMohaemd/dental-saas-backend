import { type ActionPlanner } from './action-planner';
import { type AssistantActionExecutor, type AssistantActionExecutionSummary } from './assistant-action-executor';
import { type AssistantLlmCompletionRequest, type AssistantLlmCompletionResult } from './llm-provider';
import { type PermissionGuard } from './permission-guard';
import { compactToolResult } from './tool-result-compactor';
import { type AssistantToolRegistry } from './tool-registry';

import { type AssistantPlanAction } from '../domain/assistant.types';
import { type AssistantPrincipalContext } from './assistant-service';
import { resolveRoleCapabilities } from '../../auth/application/authorization-policy';
import {
  APPLICATION_ERROR_CODES,
  ApplicationError,
} from '../../../shared/application/errors/application-error';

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
    const explicitMultiActionPlan = buildExplicitMultiActionPlan(input.content);
    const normalizedActions = (explicitMultiActionPlan ?? plannedActions)
      .map((action) => ({
        ...action,
        arguments: normalizeModelToolArguments(action.arguments),
      }))
      .filter((action) => isRequestedCatalogRead(input.content, action.tool));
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

    const deterministicWorkflowDraft = buildWorkflowDraft(
      input.content,
      normalizedActions,
      roundExecutions,
    );
    if (deterministicWorkflowDraft) {
      const workflowTool = deps.toolRegistry.get(deterministicWorkflowDraft.tool);
      deps.permissionGuard.assertCapabilities(
        effectiveCapabilities,
        workflowTool.requiredCapabilities,
        workflowTool.capabilityMatchMode,
      );
      const normalizedPayload = await deps.actionExecutor.validateWriteActionDraft({
        toolName: deterministicWorkflowDraft.tool,
        payload: deterministicWorkflowDraft.arguments,
        context: {
          scope: input.principal.scope,
          tenantId: input.principal.tenantId,
        },
      });
      pendingDrafts.push({
        ...deterministicWorkflowDraft,
        arguments: normalizedPayload,
      });
      return { reply: lastReply, executions, pendingDrafts, rounds: round, calls };
    }

    if (
      writeActions.length === 0 &&
      normalizedActions.length > 0 &&
      !hasWriteIntent(input.content)
    ) {
      return { reply: lastReply, executions, pendingDrafts, rounds: round, calls };
    }

    const [writeAction] = writeActions;
    if (writeAction) {
      let normalizedPayload: Record<string, unknown>;
      try {
        normalizedPayload = await deps.actionExecutor.validateWriteActionDraft({
          toolName: writeAction.tool,
          payload: writeAction.arguments,
          context: {
            scope: input.principal.scope,
            tenantId: input.principal.tenantId,
          },
        });
      } catch (error) {
        const validationResult = buildValidationToolResult(writeAction.tool, error);
        if (validationResult) {
          toolTurns.push({
            calls: [writeAction],
            results: [
              {
                actionId: writeAction.id,
                tool: writeAction.tool,
                ok: false,
                payload: validationResult,
              },
            ],
          });
          continue;
        }
        throw error;
      }
      pendingDrafts.push({
        ...writeAction,
        arguments: normalizedPayload,
      });
      return { reply: lastReply, executions, pendingDrafts, rounds: round, calls };
    }

    if (normalizedActions.length === 0) {
      if (plannedActions.length > 0) {
        toolTurns.push({
          calls: plannedActions,
          results: plannedActions.map((action) => ({
            actionId: action.id,
            tool: action.tool,
            ok: false,
            payload: {
              message:
                'This action was not relevant to the user request and was not executed. Respond directly to the user without tools.',
            },
          })),
        });
        continue;
      }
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

function hasWriteIntent(content: string): boolean {
  const normalized = content.toLowerCase();
  return /(create|update|change|edit|add|remove|delete|set|move|assign|modify)\b/.test(
    normalized,
  ) || /(انشئ|إنشئ|انشاء|إنشاء|اعمل|أعمل|اعملّي|أعملّي|اعملي|أعملي|كريت|إنشئلي|عدّل|عدل|تعديل|تحديث|غيّر|غير|تغيير|اضف|أضف|حذف|انقل|اربط|ربط|عيّن|عين)/u.test(
    content,
  );
}

function isRequestedCatalogRead(content: string, tool: string): boolean {
  if (!['get_company_info', 'get_submission_standards'].includes(tool)) {
    return true;
  }

  return /(company|profile|contact|working hours|about us|submission standard|requirements|من نحن|الشركة|الملف|التواصل|ساعات العمل|المتطلبات|معايير|ستاندرد)/iu.test(
    content,
  );
}

function buildValidationToolResult(toolName: string, error: unknown): Record<string, unknown> | null {
  if (
    !(error instanceof ApplicationError) ||
    error.code !== APPLICATION_ERROR_CODES.VALIDATION_ERROR ||
    !error.details
  ) {
    return null;
  }

  const issues = Array.isArray(error.details.issues) ? error.details.issues : [];
  const fields = Array.from(
    new Set(
      issues
        .map((issue) =>
          issue && typeof issue === 'object' && 'path' in issue
            ? String((issue as { path?: unknown }).path ?? '')
            : '',
        )
        .filter((field) => field.length > 0),
    ),
  );
  if (fields.length === 0) {
    return null;
  }

  return {
    code: 'ASSISTANT_TOOL_VALIDATION_FAILED',
    tool: toolName,
    fields,
    instruction:
      'Ask the user for the missing or invalid fields in the user language. Do not expose this validation payload or claim that the write was completed.',
  };
}

function buildExplicitMultiActionPlan(content: string): AssistantPlanAction[] | null {
  const lines = content
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean);
  const doctorLine = lines.find((line) => /(?:الدكتور|doctor(?:\s+name)?)/iu.test(line));
  const patientDetailsLine = lines.find((line) =>
    /(?:المريض|patient(?:\s+name)?)/iu.test(line) &&
    /(?:order\s+details|details|اوردر\s+ديتيلز|تفاصيل)/iu.test(line),
  );
  const workflowPatient = extractWorkflowPatientName(content);
  const doctorName =
    extractNameAfterKeyword(doctorLine, /الدكتور|doctor(?:\s+name)?/iu) ??
    extractNameFromContent(content, /الدكتور|doctor(?:\s+name)?/iu);
  const patientName =
    extractNameAfterKeyword(patientDetailsLine, /المريض|patient(?:\s+name)?/iu) ??
    extractNameFromContent(content, /المريض|patient(?:\s+name)?/iu);
  if (!doctorName || !patientName || !workflowPatient) {
    return null;
  }

  return [
    {
      id: 'explicit-doctor-orders',
      tool: 'search_orders',
      arguments: { doctorName },
      dependsOn: [],
    },
    {
      id: 'explicit-patient-details',
      tool: 'get_order_details',
      arguments: { patientName },
      dependsOn: [],
    },
    {
      id: 'explicit-workflow-search',
      tool: 'search_orders',
      arguments: { patientName: workflowPatient },
      dependsOn: [],
    },
  ];
}

function extractWorkflowPatientName(content: string): string | null {
  const match = content.match(
    /\bpatient(?:\s+name)?\s+([a-z][a-z \t'-]*?)\s+from\b/iu,
  );
  return match?.[1]?.trim() || null;
}

function extractNameAfterKeyword(
  line: string | undefined,
  keyword: RegExp,
): string | null {
  if (!line) {
    return null;
  }
  const match = line.match(new RegExp(`(?:${keyword.source})\\s+(.+)$`, keyword.flags));
  return match?.[1]?.trim().replace(/[.،,؛;]+$/u, '') || null;
}

function extractNameFromContent(content: string, keyword: RegExp): string | null {
  const match = content.match(new RegExp(`(?:${keyword.source})\\s+([^\\n]+)`, keyword.flags));
  return match?.[1]
    ?.replace(/\s+(?:change|update|from)\b[\s\S]*$/iu, '')
    .trim()
    .replace(/[.،,؛;]+$/u, '') || null;
}

function buildWorkflowDraft(
  content: string,
  actions: AssistantPlanAction[],
  executions: AssistantActionExecutionSummary[],
): AssistantPlanAction | null {
  const match = content.match(
    /\b(?:change|update|move|set)\s+(?:the\s+)?workflow\b[\s\S]*?\bfrom\s+([a-z]+(?:\s+check)?)\s+to\s+([a-z]+(?:\s+check)?)/iu,
  );
  if (!match) {
    return null;
  }

  const fromStatus = normalizeWorkflowStatus(match[1]);
  const toStatus = normalizeWorkflowStatus(match[2]);
  if (!fromStatus || !toStatus) {
    return null;
  }

  const patientName = extractWorkflowPatientName(content)?.toLowerCase();
  if (!patientName) {
    return null;
  }

  const actionById = new Map(actions.map((action) => [action.id, action]));
  const matchingResults = executions
    .filter((execution) => execution.status === 'executed')
    .filter((execution) => actionById.get(execution.actionId)?.tool === 'search_orders')
    .filter((execution) => {
      const argumentsValue = actionById.get(execution.actionId)?.arguments ?? {};
      const selector = [argumentsValue.patientName, argumentsValue.search]
        .filter((value): value is string => typeof value === 'string')
        .join(' ')
        .toLowerCase();
      return selector.includes(patientName);
    })
    .map((execution) => {
      const result = execution.result;
      const items =
        result && typeof result === 'object' && Array.isArray((result as { items?: unknown }).items)
          ? (result as { items: unknown[] }).items
          : [];
      return items.filter(
        (item): item is { id: string; status?: string } =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as { id?: unknown }).id === 'string',
      );
    })
    .filter((items) => items.length === 1);
  const [searchResults] = matchingResults;
  const [searchResult] = searchResults ?? [];
  if (!searchResult || searchResult.status !== fromStatus) {
    return null;
  }

  return {
    id: 'workflow-update',
    tool: 'update_order',
    arguments: {
      orderId: searchResult.id,
      payload: { status: toStatus },
    },
    dependsOn: [],
  };
}

function normalizeWorkflowStatus(value: string | undefined): string | null {
  const normalized = value?.trim().toLowerCase();
  const statuses = new Map([
    ['new', 'New'],
    ['review', 'Review'],
    ['design', 'Design'],
    ['production', 'Production'],
    ['quality check', 'Quality Check'],
    ['ready', 'Ready'],
    ['completed', 'Completed'],
    ['cancelled', 'Cancelled'],
    ['canceled', 'Cancelled'],
  ]);
  return normalized ? (statuses.get(normalized) ?? null) : null;
}
