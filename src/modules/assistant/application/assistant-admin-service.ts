import { randomUUID } from 'node:crypto';

import { resolveRoleCapabilities } from '../../auth/application/authorization-policy';
import {
  APPLICATION_ERROR_CODES,
  ApplicationError,
} from '../../../shared/application/errors/application-error';
import { PermissionGuard } from './permission-guard';
import { type AssistantPrincipalContext } from './assistant-service';
import {
  type AssistantAuditRepository,
  type AssistantConversationRecord,
  type AssistantConversationRepository,
  type AssistantLlmCallRepository,
  type AssistantReviewRepository,
  type ApprovedAnswerRepository,
} from './assistant-repositories';
import {
  type AssistantCatalogManagerRepository,
  type AssistantCatalogServiceInput,
} from './assistant-catalog-manager';
import { normalizeArabic } from '../../../shared/application/text/arabic-normalize';
import { type AssistantCompanyProfileRecord, type AssistantServiceRecord } from './assistant-catalog';

interface AssistantAdminDependencies {
  conversationRepository: AssistantConversationRepository;
  llmCallRepository: Pick<AssistantLlmCallRepository, 'list'>;
  auditRepository: Pick<AssistantAuditRepository, 'create' | 'list'>;
  catalogRepository: AssistantCatalogManagerRepository;
  reviewRepository: AssistantReviewRepository;
  approvedAnswerRepository: ApprovedAnswerRepository;
  usersDirectory?: {
    searchByName(params: {
      tenantId: string;
      search: string;
      limit: number;
    }): Promise<Array<{ userId: string; fullName: string; roles: string[] }>>;
    getByIds(params: {
      tenantId: string;
      userIds: string[];
    }): Promise<Array<{ userId: string; fullName: string; roles: string[] }>>;
  };
}

export class AssistantAdminService {
  private readonly permissionGuard = new PermissionGuard();

  public constructor(private readonly dependencies: AssistantAdminDependencies) {}

  public async listConversations(
    principal: AssistantPrincipalContext,
    input: {
      page: number;
      pageSize: number;
      userId?: string;
      userSearch?: string;
      status?: 'active' | 'pending_confirmation';
      from?: Date;
      to?: Date;
      search?: string;
    },
  ): Promise<{
    items: AssistantAdminConversationSummary[];
    total: number;
    page: number;
    pageSize: number;
  }> {
    this.assertReviewCapability(principal);
    if (!this.dependencies.conversationRepository.listTenantConversations) {
      throw new ApplicationError({
        message: 'Admin conversation listing is not supported',
        statusCode: 500,
        code: APPLICATION_ERROR_CODES.INTERNAL_ERROR,
      });
    }
    let matchingUserIds: string[] | undefined;
    if (input.userSearch?.trim() && this.dependencies.usersDirectory) {
      const matches = await this.dependencies.usersDirectory.searchByName({
        tenantId: principal.tenantId,
        search: input.userSearch.trim(),
        limit: 100,
      });
      matchingUserIds = matches.map((item) => item.userId);
      if (matchingUserIds.length === 0) {
        return { items: [], total: 0, page: input.page, pageSize: input.pageSize };
      }
    }

    const records = await this.dependencies.conversationRepository.listTenantConversations({
      tenantId: principal.tenantId,
      page: Math.min(Math.max(input.page, 1), 100_000),
      pageSize: Math.min(Math.max(input.pageSize, 1), 100),
      ...(input.userId ? { userId: input.userId } : {}),
      ...(matchingUserIds ? { userIds: matchingUserIds } : {}),
      ...(input.status ? { status: input.status } : {}),
      ...(input.from ? { from: input.from } : {}),
      ...(input.to ? { to: input.to } : {}),
      ...(input.search?.trim() ? { search: input.search.trim() } : {}),
    });

    const ownerIds = [...new Set(records.items.map((record) => record.userId))];
    const users = this.dependencies.usersDirectory
      ? await this.dependencies.usersDirectory.getByIds({
          tenantId: principal.tenantId,
          userIds: ownerIds,
        })
      : [];
    const usersById = new Map(users.map((item) => [item.userId, item]));

    await this.dependencies.auditRepository.create({
      eventId: randomUUID(),
      tenantId: principal.tenantId,
      userId: principal.userId,
      eventType: 'assistant.admin.conversation.opened',
      status: 'success',
      details: { count: records.items.length, total: records.total },
      createdAt: new Date(),
    });

    return {
      items: records.items.map((record) => ({
        id: record.conversationId,
        ownerUserId: record.userId,
        ownerName: usersById.get(record.userId)?.fullName ?? 'Unknown user',
        ownerRoles: usersById.get(record.userId)?.roles ?? [],
        title: record.title,
        status: record.status,
        createdAt: record.createdAt.toISOString(),
        updatedAt: record.updatedAt.toISOString(),
        preview: record.messages.at(-1)?.text ?? '',
      })),
      total: records.total,
      page: Math.min(Math.max(input.page, 1), 100_000),
      pageSize: Math.min(Math.max(input.pageSize, 1), 100),
    };
  }

  public async getConversationDetails(
    principal: AssistantPrincipalContext,
    conversationId: string,
  ): Promise<{
    conversation: AssistantAdminConversationView;
    llmCalls: Awaited<ReturnType<AssistantLlmCallRepository['list']>>['items'];
  }> {
    this.assertReviewCapability(principal);
    if (!this.dependencies.conversationRepository.findConversationByTenant) {
      throw new ApplicationError({
        message: 'Admin conversation retrieval is not supported',
        statusCode: 500,
        code: APPLICATION_ERROR_CODES.INTERNAL_ERROR,
      });
    }
    const conversation = await this.dependencies.conversationRepository.findConversationByTenant({
      conversationId,
      tenantId: principal.tenantId,
    });
    if (!conversation) {
      throw new ApplicationError({
        message: 'Conversation was not found',
        statusCode: 404,
        code: APPLICATION_ERROR_CODES.NOT_FOUND,
        expose: true,
      });
    }

    await this.dependencies.auditRepository.create({
      eventId: randomUUID(),
      tenantId: principal.tenantId,
      userId: principal.userId,
      conversationId,
      eventType: 'assistant.admin.conversation.opened',
      status: 'success',
      createdAt: new Date(),
      details: { ownerUserId: conversation.userId },
    });

    const llmCalls = await this.dependencies.llmCallRepository.list({
      tenantId: principal.tenantId,
      conversationId,
      page: 1,
      pageSize: 100,
    });

    return {
      conversation: toAdminConversationView(conversation),
      llmCalls: llmCalls.items,
    };
  }

  public async listAuditEvents(
    principal: AssistantPrincipalContext,
    input: {
      page: number;
      pageSize: number;
      conversationId?: string;
      userId?: string;
      eventType?: string;
    },
  ) {
    this.assertReviewCapability(principal);
    if (!this.dependencies.auditRepository.list) {
      return { items: [], total: 0 };
    }
    return this.dependencies.auditRepository.list({
      tenantId: principal.tenantId,
      page: Math.min(Math.max(input.page, 1), 100_000),
      pageSize: Math.min(Math.max(input.pageSize, 1), 100),
      ...(input.conversationId ? { conversationId: input.conversationId } : {}),
      ...(input.userId ? { userId: input.userId } : {}),
      ...(input.eventType ? { eventType: input.eventType as never } : {}),
    });
  }

  public async createReview(
    principal: AssistantPrincipalContext,
    input: {
      conversationId: string;
      messageId: string;
      verdict: 'correct' | 'incorrect';
      reason?: string;
      correctedReply?: string;
      approvedQuestion?: string;
    },
  ) {
    this.assertReviewCapability(principal);
    const now = new Date();
    if (input.verdict === 'incorrect' && !input.correctedReply?.trim()) {
      throw new ApplicationError({
        message: 'correctedReply is required when verdict is incorrect',
        statusCode: 400,
        code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
        expose: true,
      });
    }
    const conversation = this.dependencies.conversationRepository.findConversationByTenant
      ? await this.dependencies.conversationRepository.findConversationByTenant({
          conversationId: input.conversationId,
          tenantId: principal.tenantId,
        })
      : null;
    if (!conversation) {
      throw new ApplicationError({
        message: 'Conversation was not found',
        statusCode: 404,
        code: APPLICATION_ERROR_CODES.NOT_FOUND,
        expose: true,
      });
    }
    const reviewedMessage = conversation.messages.find((message) => message.id === input.messageId);
    if (!reviewedMessage || reviewedMessage.role !== 'assistant') {
      throw new ApplicationError({
        message: 'Only assistant messages can be reviewed',
        statusCode: 400,
        code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
        expose: true,
      });
    }

    const reviewId = randomUUID();
    await this.dependencies.reviewRepository.create({
      reviewId,
      tenantId: principal.tenantId,
      conversationId: input.conversationId,
      messageId: input.messageId,
      reviewerUserId: principal.userId,
      verdict: input.verdict,
      ...(input.reason?.trim() ? { reason: input.reason.trim() } : {}),
      ...(input.correctedReply?.trim()
        ? { correctedReply: input.correctedReply.trim() }
        : {}),
      createdAt: now,
      updatedAt: now,
    });

    const normalizedQuestion = normalizeQuestion(input.approvedQuestion);
    if (normalizedQuestion && input.correctedReply?.trim()) {
      await this.dependencies.approvedAnswerRepository.upsert({
        answerId: randomUUID(),
        tenantId: principal.tenantId,
        normalizedQuestion,
        question: input.approvedQuestion!.trim(),
        answer: input.correctedReply.trim(),
        sourceReviewId: reviewId,
        createdByUserId: principal.userId,
        createdAt: now,
        updatedAt: now,
      });
    }

    await this.dependencies.auditRepository.create({
      eventId: randomUUID(),
      tenantId: principal.tenantId,
      userId: principal.userId,
      conversationId: input.conversationId,
      messageId: input.messageId,
      eventType: 'assistant.admin.review.created',
      status: 'success',
      createdAt: now,
      details: {
        verdict: input.verdict,
        hasCorrection: Boolean(input.correctedReply?.trim()),
        reviewedMessageResultType: reviewedMessage.resultType,
      },
    });

    return {
      reviewId,
      verdict: input.verdict,
      ...(input.reason?.trim() ? { reason: input.reason.trim() } : {}),
      ...(input.correctedReply?.trim()
        ? { correctedReply: input.correctedReply.trim() }
        : {}),
      createdAt: now.toISOString(),
    };
  }

  public listReviews(
    principal: AssistantPrincipalContext,
    input: { page: number; pageSize: number; conversationId?: string; verdict?: 'correct' | 'incorrect' },
  ) {
    this.assertReviewCapability(principal);
    return this.dependencies.reviewRepository.listByTenant({
      tenantId: principal.tenantId,
      page: Math.min(Math.max(input.page, 1), 100_000),
      pageSize: Math.min(Math.max(input.pageSize, 1), 100),
      ...(input.conversationId ? { conversationId: input.conversationId } : {}),
      ...(input.verdict ? { verdict: input.verdict } : {}),
    });
  }

  public listApprovedAnswers(
    principal: AssistantPrincipalContext,
    input: { page: number; pageSize: number; search?: string },
  ) {
    this.assertReviewCapability(principal);
    return this.dependencies.approvedAnswerRepository.listByTenant({
      tenantId: principal.tenantId,
      page: Math.min(Math.max(input.page, 1), 100_000),
      pageSize: Math.min(Math.max(input.pageSize, 1), 100),
      ...(input.search?.trim() ? { search: input.search.trim() } : {}),
    });
  }

  public async getCompanyProfile(principal: AssistantPrincipalContext) {
    this.assertCatalogCapability(principal);
    return this.dependencies.catalogRepository.getCompanyProfile(principal.tenantId);
  }

  public async updateCompanyProfile(
    principal: AssistantPrincipalContext,
    profile: AssistantCompanyProfileRecord,
  ) {
    this.assertCatalogCapability(principal);
    const before = await this.dependencies.catalogRepository.getCompanyProfile(principal.tenantId);
    await this.dependencies.catalogRepository.upsertCompanyProfile(principal.tenantId, profile);
    await this.dependencies.auditRepository.create({
      eventId: randomUUID(),
      tenantId: principal.tenantId,
      userId: principal.userId,
      eventType: 'assistant.admin.catalog.companyProfile.updated',
      status: 'success',
      createdAt: new Date(),
      details: { before, after: profile },
    });
  }

  public async listServices(principal: AssistantPrincipalContext, includeInactive = false) {
    this.assertCatalogCapability(principal);
    return this.dependencies.catalogRepository.listServices(principal.tenantId, includeInactive);
  }

  public async upsertService(
    principal: AssistantPrincipalContext,
    service: AssistantCatalogServiceInput,
  ) {
    this.assertCatalogCapability(principal);
    if (service.basePrice < 0) {
      throw new ApplicationError({
        message: 'basePrice must be greater than or equal to 0',
        statusCode: 400,
        code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
        expose: true,
      });
    }

    const before = await this.dependencies.catalogRepository
      .listServices(principal.tenantId, true)
      .then((items) => items.find((item) => item.serviceId === service.serviceId) ?? null);
    await this.dependencies.catalogRepository.upsertService(principal.tenantId, service);
    await this.dependencies.auditRepository.create({
      eventId: randomUUID(),
      tenantId: principal.tenantId,
      userId: principal.userId,
      eventType: 'assistant.admin.catalog.service.upserted',
      status: 'success',
      createdAt: new Date(),
      details: { serviceId: service.serviceId, before, after: service },
    });
  }

  public async deactivateService(
    principal: AssistantPrincipalContext,
    serviceId: string,
  ): Promise<void> {
    this.assertCatalogCapability(principal);
    const before = await this.dependencies.catalogRepository
      .listServices(principal.tenantId, true)
      .then((items) => items.find((item) => item.serviceId === serviceId) ?? null);
    await this.dependencies.catalogRepository.deactivateService(principal.tenantId, serviceId);
    await this.dependencies.auditRepository.create({
      eventId: randomUUID(),
      tenantId: principal.tenantId,
      userId: principal.userId,
      eventType: 'assistant.admin.catalog.service.deactivated',
      status: 'success',
      createdAt: new Date(),
      details: { serviceId, before },
    });
  }

  private assertReviewCapability(principal: AssistantPrincipalContext): void {
    const effectiveCapabilities = new Set(resolveRoleCapabilities(principal.roles));
    this.permissionGuard.assertCapabilities(
      effectiveCapabilities,
      ['assistant.conversations.review'],
      'all',
    );
  }

  private assertCatalogCapability(principal: AssistantPrincipalContext): void {
    const effectiveCapabilities = new Set(resolveRoleCapabilities(principal.roles));
    this.permissionGuard.assertCapabilities(
      effectiveCapabilities,
      ['assistant.catalog.manage'],
      'all',
    );
  }
}

function normalizeQuestion(value: string | undefined): string | null {
  const raw = value?.trim();
  if (!raw) {
    return null;
  }

  return normalizeArabic(raw).toLowerCase().replace(/\s+/g, ' ');
}

interface AssistantAdminConversationSummary {
  id: string;
  ownerUserId: string;
  ownerName: string;
  ownerRoles: string[];
  title: string;
  status: 'active' | 'pending_confirmation';
  createdAt: string;
  updatedAt: string;
  preview: string;
}

interface AssistantAdminConversationView {
  id: string;
  ownerUserId: string;
  title: string;
  status: 'active' | 'pending_confirmation';
  createdAt: string;
  updatedAt: string;
  messages: Array<{
    id: string;
    role: 'user' | 'assistant';
    text: string;
    resultType: string;
    createdAt: string;
    metadata?: Record<string, unknown>;
  }>;
}

function toAdminConversationView(record: AssistantConversationRecord): AssistantAdminConversationView {
  return {
    id: record.conversationId,
    ownerUserId: record.userId,
    title: record.title,
    status: record.status,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    messages: record.messages.map((message) => ({
      id: message.id,
      role: message.role,
      text: message.text,
      resultType: message.resultType,
      createdAt: message.createdAt.toISOString(),
      ...(message.metadata ? { metadata: message.metadata } : {}),
    })),
  };
}
