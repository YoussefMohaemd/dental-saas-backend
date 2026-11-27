import { type Request, type Response } from 'express';

import {
  APPLICATION_ERROR_CODES,
  ApplicationError,
} from '../../../shared/application/errors/application-error';
import { sendCreated, sendOk } from '../../../shared/presentation/http/api-response';
import { getAuthenticatedDataScope } from '../../../shared/presentation/http/http-utils';
import { ensureObjectId } from '../../../shared/presentation/http/http-utils';
import { type RequestWithContext } from '../../../shared/presentation/http/request-context';
import { fileLog, formatNewRequestBanner, generateCorrelationId } from '../../../config/file-logger';
import { type AssistantService } from '../application/assistant-service';
import { type AssistantAdminService } from '../application/assistant-admin-service';
import { type TranscriptionService } from '../application/transcription-service';
import {
  assistantActionIdParamSchema,
  assistantAdminApprovedAnswersQuerySchema,
  assistantAdminAuditQuerySchema,
  assistantAdminCatalogServicesQuerySchema,
  assistantAdminCompanyProfileSchema,
  assistantAdminListConversationsQuerySchema,
  assistantAdminReviewBodySchema,
  assistantAdminReviewsQuerySchema,
  assistantAdminServiceBodySchema,
  assistantConfirmBodySchema,
  assistantConversationIdParamSchema,
  assistantCreateConversationBodySchema,
  assistantListConversationsQuerySchema,
  assistantLlmCallsQuerySchema,
  assistantMessageBodySchema,
  assistantLookupKindParamSchema,
  assistantLookupQuerySchema,
  assistantTranscribeQuerySchema,
} from './assistant.schemas';
import { type AssistantLookupService } from '../application/assistant-lookup-service';

export class AssistantController {
  public constructor(
    private readonly assistantService: AssistantService,
    private readonly lookupService?: AssistantLookupService,
    private readonly transcriptionService?: TranscriptionService,
    private readonly adminService?: AssistantAdminService,
  ) {}

  public getSuggestions = async (req: Request, res: Response): Promise<void> => {
    const principal = await readPrincipal(req);
    const suggestions = await this.assistantService.getSuggestions(principal);
    sendOk(
      res,
      {
        suggestions,
        capabilities: this.assistantService.getCapabilities(),
      },
      buildRequestMeta(req),
    );
  };

  public listConversations = async (req: Request, res: Response): Promise<void> => {
    const principal = await readPrincipal(req);
    const query = assistantListConversationsQuerySchema.parse(req.query);
    const conversations = await this.assistantService.listConversations(principal, {
      ...(query.limit !== undefined ? { limit: query.limit } : {}),
    });
    sendOk(res, conversations, buildRequestMeta(req));
  };

  public createConversation = async (req: Request, res: Response): Promise<void> => {
    const principal = await readPrincipal(req);
    const payload = assistantCreateConversationBodySchema.parse(req.body);
    const conversation = await this.assistantService.createConversation({
      ...principal,
      ...(payload.title ? { title: payload.title } : {}),
    });

    sendCreated(res, conversation, buildRequestMeta(req));
  };

  public getConversation = async (req: Request, res: Response): Promise<void> => {
    const principal = await readPrincipal(req);
    const { conversationId } = assistantConversationIdParamSchema.parse(req.params);
    const conversation = await this.assistantService.getConversation(principal, conversationId);
    sendOk(res, conversation, buildRequestMeta(req));
  };

  public postMessage = async (req: Request, res: Response): Promise<void> => {
    const principal = await readPrincipal(req);
    const { conversationId } = assistantConversationIdParamSchema.parse(req.params);
    const payload = assistantMessageBodySchema.parse(req.body);
    const languageHint =
      payload.languageHint ?? parseLanguageHeader(req.header('x-language-hint')) ?? 'ar';
    const corr = generateCorrelationId();
    fileLog(
      'INFO',
      `${formatNewRequestBanner('/api/v1/assistant/conversations/:conversationId/messages')} corr=${corr}`,
    );
    fileLog('INFO', `conversationId=${conversationId} languageHint=${languageHint} corr=${corr}`);
    try {
      const result = await this.assistantService.postMessage(principal, {
        conversationId,
        content: payload.content,
        languageHint,
        corr,
      });
      fileLog('INFO', `assistant message handled successfully corr=${corr}`);
      sendOk(res, result, buildRequestMeta(req));
    } catch (error) {
      fileLog('ERROR', `assistant message failed: ${errorMessageOf(error)} corr=${corr}`);
      throw error;
    }
  };

  public confirmAction = async (req: Request, res: Response): Promise<void> => {
    const principal = await readPrincipal(req);
    const { actionId } = assistantActionIdParamSchema.parse(req.params);
    const payload = assistantConfirmBodySchema.parse(req.body);
    const corr = generateCorrelationId();
    fileLog(
      'INFO',
      `${formatNewRequestBanner('/api/v1/assistant/actions/:actionId/confirm')} corr=${corr}`,
    );
    fileLog('INFO', `actionId=${actionId} corr=${corr}`);
    try {
      const result = await this.assistantService.confirmAction(principal, {
        actionId,
        confirmationToken: payload.confirmationToken,
        corr,
      });
      fileLog('INFO', `action ${actionId} confirmed and executed successfully corr=${corr}`);
      sendOk(res, result, buildRequestMeta(req));
    } catch (error) {
      fileLog('ERROR', `action ${actionId} confirmation failed: ${errorMessageOf(error)} corr=${corr}`);
      throw error;
    }
  };

  public listLlmCalls = async (req: Request, res: Response): Promise<void> => {
    const principal = await readPrincipal(req);
    const query = assistantLlmCallsQuerySchema.parse(req.query);
    const result = await this.assistantService.listLlmCalls(principal, query);
    sendOk(res, result, buildRequestMeta(req));
  };

  public listAdminConversations = async (req: Request, res: Response): Promise<void> => {
    const adminService = this.requireAdminService();
    const principal = await readPrincipal(req);
    const query = assistantAdminListConversationsQuerySchema.parse(req.query);
    const result = await adminService.listConversations(principal, {
      page: query.page,
      pageSize: query.pageSize,
      ...(query.userId ? { userId: query.userId } : {}),
      ...(query.userSearch ? { userSearch: query.userSearch } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.from ? { from: query.from } : {}),
      ...(query.to ? { to: query.to } : {}),
      ...(query.search ? { search: query.search } : {}),
    });
    sendOk(res, result, buildRequestMeta(req));
  };

  public getAdminConversation = async (req: Request, res: Response): Promise<void> => {
    const adminService = this.requireAdminService();
    const principal = await readPrincipal(req);
    const { conversationId } = assistantConversationIdParamSchema.parse(req.params);
    const result = await adminService.getConversationDetails(principal, conversationId);
    sendOk(res, result, buildRequestMeta(req));
  };

  public listAdminAuditEvents = async (req: Request, res: Response): Promise<void> => {
    const adminService = this.requireAdminService();
    const principal = await readPrincipal(req);
    const query = assistantAdminAuditQuerySchema.parse(req.query);
    const result = await adminService.listAuditEvents(principal, {
      page: query.page,
      pageSize: query.pageSize,
      ...(query.conversationId ? { conversationId: query.conversationId } : {}),
      ...(query.userId ? { userId: query.userId } : {}),
      ...(query.eventType ? { eventType: query.eventType } : {}),
    });
    sendOk(res, result, buildRequestMeta(req));
  };

  public createAdminReview = async (req: Request, res: Response): Promise<void> => {
    const adminService = this.requireAdminService();
    const principal = await readPrincipal(req);
    const payload = assistantAdminReviewBodySchema.parse(req.body);
    const result = await adminService.createReview(principal, {
      conversationId: payload.conversationId,
      messageId: payload.messageId,
      verdict: payload.verdict,
      ...(payload.reason ? { reason: payload.reason } : {}),
      ...(payload.correctedReply ? { correctedReply: payload.correctedReply } : {}),
      ...(payload.approvedQuestion ? { approvedQuestion: payload.approvedQuestion } : {}),
    });
    sendCreated(res, result, buildRequestMeta(req));
  };

  public listAdminReviews = async (req: Request, res: Response): Promise<void> => {
    const adminService = this.requireAdminService();
    const principal = await readPrincipal(req);
    const query = assistantAdminReviewsQuerySchema.parse(req.query);
    const result = await adminService.listReviews(principal, {
      page: query.page,
      pageSize: query.pageSize,
      ...(query.conversationId ? { conversationId: query.conversationId } : {}),
      ...(query.verdict ? { verdict: query.verdict } : {}),
    });
    sendOk(res, result, buildRequestMeta(req));
  };

  public listAdminApprovedAnswers = async (req: Request, res: Response): Promise<void> => {
    const adminService = this.requireAdminService();
    const principal = await readPrincipal(req);
    const query = assistantAdminApprovedAnswersQuerySchema.parse(req.query);
    const result = await adminService.listApprovedAnswers(principal, {
      page: query.page,
      pageSize: query.pageSize,
      ...(query.search ? { search: query.search } : {}),
    });
    sendOk(res, result, buildRequestMeta(req));
  };

  public getAdminCompanyProfile = async (req: Request, res: Response): Promise<void> => {
    const adminService = this.requireAdminService();
    const principal = await readPrincipal(req);
    const result = await adminService.getCompanyProfile(principal);
    sendOk(res, result, buildRequestMeta(req));
  };

  public updateAdminCompanyProfile = async (req: Request, res: Response): Promise<void> => {
    const adminService = this.requireAdminService();
    const principal = await readPrincipal(req);
    const payload = assistantAdminCompanyProfileSchema.parse(req.body);
    await adminService.updateCompanyProfile(principal, payload);
    sendOk(res, { success: true }, buildRequestMeta(req));
  };

  public listAdminCatalogServices = async (req: Request, res: Response): Promise<void> => {
    const adminService = this.requireAdminService();
    const principal = await readPrincipal(req);
    const query = assistantAdminCatalogServicesQuerySchema.parse(req.query);
    const services = await adminService.listServices(principal, query.includeInactive);
    sendOk(res, services, buildRequestMeta(req));
  };

  public upsertAdminCatalogService = async (req: Request, res: Response): Promise<void> => {
    const adminService = this.requireAdminService();
    const principal = await readPrincipal(req);
    const payload = assistantAdminServiceBodySchema.parse(req.body);
    const serviceIdParam = req.params.serviceId;
    const serviceIdFromParam =
      typeof serviceIdParam === 'string' ? serviceIdParam.trim() : undefined;
    const resolvedPayload = serviceIdFromParam
      ? { ...payload, serviceId: serviceIdFromParam }
      : payload;
    await adminService.upsertService(principal, resolvedPayload);
    sendOk(res, { success: true }, buildRequestMeta(req));
  };

  public deactivateAdminCatalogService = async (req: Request, res: Response): Promise<void> => {
    const adminService = this.requireAdminService();
    const principal = await readPrincipal(req);
    const rawServiceId = req.params.serviceId;
    const serviceId = typeof rawServiceId === 'string' ? rawServiceId.trim() : '';
    if (!serviceId) {
      throw new ApplicationError({
        message: 'serviceId is required',
        statusCode: 400,
        code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
        expose: true,
      });
    }
    await adminService.deactivateService(principal, serviceId);
    sendOk(res, { success: true }, buildRequestMeta(req));
  };

  public lookup = async (req: Request, res: Response): Promise<void> => {
    if (!this.lookupService) {
      throw new ApplicationError({
        message: 'Assistant lookup is not configured',
        statusCode: 503,
        code: APPLICATION_ERROR_CODES.INTERNAL_ERROR,
      });
    }
    const principal = await readPrincipal(req);
    const { kind } = assistantLookupKindParamSchema.parse(req.params);
    const query = assistantLookupQuerySchema.parse(req.query);
    const result = await this.lookupService.lookup({
      kind,
      query: query.q,
      scope: principal.scope,
      ...(query.clinicId ? { clinicId: query.clinicId } : {}),
      limit: query.limit,
    });
    sendOk(res, result, buildRequestMeta(req));
  };

  public transcribe = async (req: Request, res: Response): Promise<void> => {
    if (!this.transcriptionService) {
      throw new ApplicationError({
        message: 'Assistant transcription is not configured',
        statusCode: 503,
        code: APPLICATION_ERROR_CODES.INTERNAL_ERROR,
      });
    }
    const start = Date.now();
    const payload: unknown = req.body;
    if (!Buffer.isBuffer(payload)) {
      throw new ApplicationError({
        message: 'Audio payload is required',
        statusCode: 400,
        code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
        expose: true,
      });
    }

    const contentType = req.header('content-type') ?? '';
    const scope = readTranscribeScope(req);
    const query = assistantTranscribeQuerySchema.parse(req.query);
    const languageHint =
      query.language ?? parseLanguageHeader(req.header('x-language-hint')) ?? 'ar';
    const corr = generateCorrelationId();
    fileLog('INFO', `${formatNewRequestBanner('/api/v1/assistant/transcribe')} corr=${corr}`);
    fileLog('INFO', `language=${languageHint} sizeBytes=${payload.byteLength} corr=${corr}`);

    let result: Awaited<ReturnType<TranscriptionService['transcribe']>>;
    try {
      result = await this.transcriptionService.transcribe({
        audio: payload,
        mimeType: contentType,
        language: languageHint,
        scope,
      });
    } catch (error) {
      const latencyMs = Date.now() - start;
      fileLog(
        'ERROR',
        `transcription failed after ${latencyMs}ms: ${errorMessageOf(error)} corr=${corr}`,
      );
      throw error;
    }
    const latencyMs = Date.now() - start;
    fileLog(
      'INFO',
      `transcription succeeded provider=${result.provider} durationMs=${latencyMs} corr=${corr}`,
    );
    const requestWithLog = req as Request & {
      log?: { info: (payload: Record<string, unknown>, message: string) => void };
    };
    requestWithLog.log?.info(
      {
        provider: result.provider,
        sizeBytes: payload.byteLength,
        latencyMs,
        success: true,
      },
      'assistant transcription completed',
    );

    sendOk(res, result, buildRequestMeta(req));
  };

  private requireAdminService(): AssistantAdminService {
    if (!this.adminService) {
      throw new ApplicationError({
        message: 'Assistant admin service is not configured',
        statusCode: 503,
        code: APPLICATION_ERROR_CODES.INTERNAL_ERROR,
      });
    }
    return this.adminService;
  }
}

async function readPrincipal(req: Request): Promise<{
  tenantId: string;
  userId: string;
  roles: string[];
  scope: Awaited<ReturnType<typeof getAuthenticatedDataScope>>;
}> {
  const requestWithContext = req as RequestWithContext;
  const principal = requestWithContext.context?.principal;
  if (!principal) {
    throw new ApplicationError({
      message: 'Authentication is required',
      statusCode: 401,
      code: APPLICATION_ERROR_CODES.UNAUTHORIZED,
      expose: true,
    });
  }

  const tenantId = ensureObjectId(principal.tenantId, 'tenantId').toHexString();
  const userId = ensureObjectId(principal.userId, 'userId').toHexString();
  const scope = await getAuthenticatedDataScope(req);
  return {
    tenantId,
    userId,
    roles: principal.roles,
    scope,
  };
}

function buildRequestMeta(req: Request): { requestId?: string } | undefined {
  const requestWithContext = req as RequestWithContext;
  return requestWithContext.context?.requestId
    ? { requestId: requestWithContext.context.requestId }
    : undefined;
}

function errorMessageOf(error: unknown): string {
  if (error instanceof ApplicationError) {
    return error.message;
  }
  return error instanceof Error ? error.message : String(error);
}

function parseLanguageHeader(value: string | undefined): 'ar' | 'en' | undefined {
  if (!value) {
    return undefined;
  }

  const parsed = assistantTranscribeQuerySchema.shape.language.safeParse(value);
  if (!parsed.success) {
    return undefined;
  }
  return parsed.data;
}

function readTranscribeScope(req: Request): {
  tenantId: ReturnType<typeof ensureObjectId>;
  userId: ReturnType<typeof ensureObjectId>;
  roles: string[];
  isAdmin: boolean;
} {
  const requestWithContext = req as RequestWithContext;
  const principal = requestWithContext.context?.principal;
  if (!principal) {
    throw new ApplicationError({
      message: 'Authentication is required',
      statusCode: 401,
      code: APPLICATION_ERROR_CODES.UNAUTHORIZED,
      expose: true,
    });
  }
  const roles = principal.roles.map((role) => String(role));
  return {
    tenantId: ensureObjectId(principal.tenantId, 'tenantId'),
    userId: ensureObjectId(principal.userId, 'userId'),
    roles,
    isAdmin: roles.some((role) => role.toLowerCase() === 'admin'),
  };
}
