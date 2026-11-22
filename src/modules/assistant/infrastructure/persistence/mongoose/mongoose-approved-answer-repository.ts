import { Types } from 'mongoose';

import {
  type ApprovedAnswerRecord,
  type ApprovedAnswerRepository,
} from '../../../application/assistant-repositories';
import { ApprovedAnswerModel } from './approved-answer.model';

export class MongooseApprovedAnswerRepository implements ApprovedAnswerRepository {
  public async upsert(record: ApprovedAnswerRecord): Promise<void> {
    await ApprovedAnswerModel.updateOne(
      {
        tenantId: new Types.ObjectId(record.tenantId),
        normalizedQuestion: record.normalizedQuestion,
      },
      {
        $set: {
          answerId: record.answerId,
          question: record.question,
          answer: record.answer,
          sourceReviewId: record.sourceReviewId,
          createdByUserId: new Types.ObjectId(record.createdByUserId),
          updatedAt: record.updatedAt,
        },
        $setOnInsert: {
          tenantId: new Types.ObjectId(record.tenantId),
          normalizedQuestion: record.normalizedQuestion,
          createdAt: record.createdAt,
        },
      },
      { upsert: true },
    ).exec();
  }

  public async findByNormalizedQuestion(params: {
    tenantId: string;
    normalizedQuestion: string;
  }): Promise<ApprovedAnswerRecord | null> {
    const row = await ApprovedAnswerModel.findOne({
      tenantId: new Types.ObjectId(params.tenantId),
      normalizedQuestion: params.normalizedQuestion,
    })
      .lean()
      .exec();
    if (!row) {
      return null;
    }

    return {
      answerId: row.answerId,
      tenantId: String(row.tenantId),
      normalizedQuestion: row.normalizedQuestion,
      question: row.question,
      answer: row.answer,
      ...(row.sourceReviewId ? { sourceReviewId: row.sourceReviewId } : {}),
      createdByUserId: String(row.createdByUserId),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  public async listByTenant(params: {
    tenantId: string;
    search?: string;
    page: number;
    pageSize: number;
  }): Promise<{ items: ApprovedAnswerRecord[]; total: number }> {
    const filter: Record<string, unknown> = {
      tenantId: new Types.ObjectId(params.tenantId),
    };
    if (params.search?.trim()) {
      const regex = new RegExp(escapeRegex(params.search.trim()), 'i');
      filter.$or = [{ question: regex }, { answer: regex }];
    }

    const [rows, total] = await Promise.all([
      ApprovedAnswerModel.find(filter)
        .sort({ updatedAt: -1, _id: -1 })
        .skip((params.page - 1) * params.pageSize)
        .limit(params.pageSize)
        .lean()
        .exec(),
      ApprovedAnswerModel.countDocuments(filter),
    ]);

    return {
      items: rows.map((row) => ({
        answerId: row.answerId,
        tenantId: String(row.tenantId),
        normalizedQuestion: row.normalizedQuestion,
        question: row.question,
        answer: row.answer,
        ...(row.sourceReviewId ? { sourceReviewId: row.sourceReviewId } : {}),
        createdByUserId: String(row.createdByUserId),
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      })),
      total,
    };
  }
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
