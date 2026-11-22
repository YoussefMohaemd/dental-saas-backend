import { Types } from 'mongoose';

import {
  type AssistantReviewRecord,
  type AssistantReviewRepository,
} from '../../../application/assistant-repositories';
import { AssistantReviewModel } from './assistant-review.model';

export class MongooseAssistantReviewRepository implements AssistantReviewRepository {
  public async create(record: {
    reviewId: string;
    tenantId: string;
    conversationId: string;
    messageId: string;
    reviewerUserId: string;
    verdict: 'correct' | 'incorrect';
    reason?: string;
    correctedReply?: string;
    createdAt: Date;
    updatedAt: Date;
  }): Promise<void> {
    await AssistantReviewModel.create({
      reviewId: record.reviewId,
      tenantId: new Types.ObjectId(record.tenantId),
      conversationId: record.conversationId,
      messageId: record.messageId,
      reviewerUserId: new Types.ObjectId(record.reviewerUserId),
      verdict: record.verdict,
      reason: record.reason,
      correctedReply: record.correctedReply,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    });
  }

  public async listByTenant(params: {
    tenantId: string;
    conversationId?: string;
    verdict?: 'correct' | 'incorrect';
    page: number;
    pageSize: number;
  }): Promise<{ items: AssistantReviewRecord[]; total: number }> {
    const filter: Record<string, unknown> = {
      tenantId: new Types.ObjectId(params.tenantId),
    };
    if (params.conversationId) filter.conversationId = params.conversationId;
    if (params.verdict) filter.verdict = params.verdict;

    const [rows, total] = await Promise.all([
      AssistantReviewModel.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((params.page - 1) * params.pageSize)
        .limit(params.pageSize)
        .lean()
        .exec(),
      AssistantReviewModel.countDocuments(filter),
    ]);

    return {
      items: rows.map((row) => ({
        reviewId: row.reviewId,
        tenantId: String(row.tenantId),
        conversationId: row.conversationId,
        messageId: row.messageId,
        reviewerUserId: String(row.reviewerUserId),
        verdict: row.verdict,
        ...(row.reason ? { reason: row.reason } : {}),
        ...(row.correctedReply ? { correctedReply: row.correctedReply } : {}),
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      })),
      total,
    };
  }
}
