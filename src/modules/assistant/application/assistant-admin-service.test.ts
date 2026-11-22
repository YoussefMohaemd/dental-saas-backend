import { describe, expect, it } from 'vitest';
import { Types } from 'mongoose';

import { APPLICATION_ERROR_CODES } from '../../../shared/application/errors/application-error';
import {
  InMemoryAssistantAuditRepository,
  InMemoryAssistantConversationRepository,
  InMemoryAssistantLlmCallRepository,
  InMemoryAssistantReviewRepository,
  InMemoryApprovedAnswerRepository,
} from '../infrastructure/persistence/in-memory-assistant-repositories';
import { AssistantAdminService } from './assistant-admin-service';
import { type AssistantCatalogManagerRepository } from './assistant-catalog-manager';

function principal(roles: string[], userId = '66f1000000000000000000aa') {
  return {
    tenantId: '66f100000000000000000001',
    userId,
    roles,
    scope: {
      tenantId: new Types.ObjectId('66f100000000000000000001'),
      userId: new Types.ObjectId(userId),
      roles,
      isAdmin: roles.includes('admin'),
      isDoctor: roles.includes('doctor'),
      isTechnician: roles.includes('technician'),
      isStaff: roles.includes('staff'),
      isManager: roles.includes('manager'),
    },
  };
}

function catalogRepositoryStub(): AssistantCatalogManagerRepository {
  return {
    listServices: async () => [],
    getCompanyProfile: async () => null,
    upsertCompanyProfile: async () => undefined,
    upsertService: async () => undefined,
    deactivateService: async () => undefined,
  };
}

describe('AssistantAdminService', () => {
  it('allows admin to list tenant conversations across users', async () => {
    const conversationRepository = new InMemoryAssistantConversationRepository();
    await conversationRepository.create({
      conversationId: 'conv-1',
      tenantId: '66f100000000000000000001',
      userId: '66f1000000000000000000aa',
      title: 'A',
      initialMessage: {
        id: 'm1',
        role: 'assistant',
        text: 'hi',
        createdAt: new Date(),
        resultType: 'text',
      },
    });
    await conversationRepository.create({
      conversationId: 'conv-2',
      tenantId: '66f100000000000000000001',
      userId: '66f1000000000000000000bb',
      title: 'B',
      initialMessage: {
        id: 'm2',
        role: 'assistant',
        text: 'hi',
        createdAt: new Date(),
        resultType: 'text',
      },
    });

    const service = new AssistantAdminService({
      conversationRepository,
      llmCallRepository: new InMemoryAssistantLlmCallRepository(),
      auditRepository: new InMemoryAssistantAuditRepository(),
      catalogRepository: catalogRepositoryStub(),
      reviewRepository: new InMemoryAssistantReviewRepository(),
      approvedAnswerRepository: new InMemoryApprovedAnswerRepository(),
      usersDirectory: {
        searchByName: async () => [],
        getByIds: async (params) =>
          params.userIds.map((userId) => ({
            userId,
            fullName: userId === '66f1000000000000000000aa' ? 'Admin One' : 'Doctor B',
            roles: userId === '66f1000000000000000000aa' ? ['admin'] : ['doctor'],
          })),
      },
    });

    const result = await service.listConversations(principal(['admin']), {
      page: 1,
      pageSize: 10,
    });

    expect(result.items).toHaveLength(2);
    expect(result.total).toBe(2);
    expect(result.items[0]?.ownerName).toBeDefined();
  });

  it('rejects non-admin user when listing admin conversations', async () => {
    const service = new AssistantAdminService({
      conversationRepository: new InMemoryAssistantConversationRepository(),
      llmCallRepository: new InMemoryAssistantLlmCallRepository(),
      auditRepository: new InMemoryAssistantAuditRepository(),
      catalogRepository: catalogRepositoryStub(),
      reviewRepository: new InMemoryAssistantReviewRepository(),
      approvedAnswerRepository: new InMemoryApprovedAnswerRepository(),
    });

    await expect(
      service.listConversations(principal(['staff']), { page: 1, pageSize: 10 }),
    ).rejects.toMatchObject({
      code: APPLICATION_ERROR_CODES.FORBIDDEN,
    });
  });

  it('requires corrected reply for incorrect verdict', async () => {
    const conversationRepository = new InMemoryAssistantConversationRepository();
    await conversationRepository.create({
      conversationId: 'conv-1',
      tenantId: '66f100000000000000000001',
      userId: '66f1000000000000000000aa',
      title: 'A',
      initialMessage: {
        id: 'm1',
        role: 'assistant',
        text: 'hi',
        createdAt: new Date(),
        resultType: 'text',
      },
    });

    const service = new AssistantAdminService({
      conversationRepository,
      llmCallRepository: new InMemoryAssistantLlmCallRepository(),
      auditRepository: new InMemoryAssistantAuditRepository(),
      catalogRepository: catalogRepositoryStub(),
      reviewRepository: new InMemoryAssistantReviewRepository(),
      approvedAnswerRepository: new InMemoryApprovedAnswerRepository(),
    });

    await expect(
      service.createReview(principal(['admin']), {
        conversationId: 'conv-1',
        messageId: 'm1',
        verdict: 'incorrect',
        reason: 'wrong',
      }),
    ).rejects.toMatchObject({
      code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
    });
  });

  it('creates review and approved answer in one operation', async () => {
    const conversationRepository = new InMemoryAssistantConversationRepository();
    await conversationRepository.create({
      conversationId: 'conv-1',
      tenantId: '66f100000000000000000001',
      userId: '66f1000000000000000000aa',
      title: 'A',
      initialMessage: {
        id: 'm1',
        role: 'assistant',
        text: 'hi',
        createdAt: new Date(),
        resultType: 'text',
      },
    });

    const reviewRepository = new InMemoryAssistantReviewRepository();
    const approvedAnswerRepository = new InMemoryApprovedAnswerRepository();
    const service = new AssistantAdminService({
      conversationRepository,
      llmCallRepository: new InMemoryAssistantLlmCallRepository(),
      auditRepository: new InMemoryAssistantAuditRepository(),
      catalogRepository: catalogRepositoryStub(),
      reviewRepository,
      approvedAnswerRepository,
    });

    const review = await service.createReview(principal(['admin']), {
      conversationId: 'conv-1',
      messageId: 'm1',
      verdict: 'incorrect',
      reason: 'wrong price',
      correctedReply: 'Correct answer',
      approvedQuestion: 'كم سعر الخدمة؟',
    });

    expect(review.verdict).toBe('incorrect');
    const approvedAnswers = await approvedAnswerRepository.listByTenant({
      tenantId: '66f100000000000000000001',
      page: 1,
      pageSize: 10,
    });
    expect(approvedAnswers.items[0]?.answer).toBe('Correct answer');
  });
});
