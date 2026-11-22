import { Types } from 'mongoose';

import { type AssistantAuditEventRecord, type AssistantAuditRepository } from '../../../application/assistant-repositories';
import { AssistantAuditEventModel } from './assistant-audit-event.model';

export class MongooseAssistantAuditRepository implements AssistantAuditRepository {
  public async create(event: AssistantAuditEventRecord): Promise<void> {
    await AssistantAuditEventModel.create({
      eventId: event.eventId,
      tenantId: new Types.ObjectId(event.tenantId),
      userId: new Types.ObjectId(event.userId),
      conversationId: event.conversationId,
      messageId: event.messageId,
      actionId: event.actionId,
      eventType: event.eventType,
      status: event.status,
      details: event.details,
      createdAt: event.createdAt,
      updatedAt: event.createdAt,
    });
  }

  public async list(params: {
    tenantId: string;
    conversationId?: string;
    userId?: string;
    eventType?: AssistantAuditEventRecord['eventType'];
    page: number;
    pageSize: number;
  }): Promise<{ items: AssistantAuditEventRecord[]; total: number }> {
    const filter: Record<string, unknown> = {
      tenantId: new Types.ObjectId(params.tenantId),
    };
    if (params.conversationId) filter.conversationId = params.conversationId;
    if (params.userId) filter.userId = new Types.ObjectId(params.userId);
    if (params.eventType) filter.eventType = params.eventType;

    const [rows, total] = await Promise.all([
      AssistantAuditEventModel.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((params.page - 1) * params.pageSize)
        .limit(params.pageSize)
        .lean()
        .exec(),
      AssistantAuditEventModel.countDocuments(filter),
    ]);

    return {
      items: rows.map((row) => ({
        eventId: row.eventId,
        tenantId: String(row.tenantId),
        userId: String(row.userId),
        ...(row.conversationId ? { conversationId: row.conversationId } : {}),
        ...(row.messageId ? { messageId: row.messageId } : {}),
        ...(row.actionId ? { actionId: row.actionId } : {}),
        eventType: row.eventType,
        status: row.status,
        ...(row.details ? { details: row.details as Record<string, unknown> } : {}),
        createdAt: row.createdAt,
      })),
      total,
    };
  }
}
