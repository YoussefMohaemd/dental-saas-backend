import {
  type AssistantAuditEventRecord,
  type AssistantAuditRepository,
  type AssistantLlmCallRecord,
  type AssistantLlmCallRepository,
  type AssistantReviewRecord,
  type AssistantReviewRepository,
  type AssistantConversationRecord,
  type AssistantConversationRepository,
  type AssistantPendingActionRecord,
  type AssistantPendingActionRepository,
  type ApprovedAnswerRecord,
  type ApprovedAnswerRepository,
} from '../../application/assistant-repositories';

export class InMemoryAssistantConversationRepository implements AssistantConversationRepository {
  private readonly conversations = new Map<string, AssistantConversationRecord>();

  public create(params: {
    conversationId: string;
    tenantId: string;
    userId: string;
    title: string;
    initialMessage: AssistantConversationRecord['messages'][number];
  }): Promise<AssistantConversationRecord> {
    const now = new Date();
    const record: AssistantConversationRecord = {
      conversationId: params.conversationId,
      tenantId: params.tenantId,
      userId: params.userId,
      title: params.title,
      status: 'active',
      messages: [params.initialMessage],
      createdAt: now,
      updatedAt: now,
    };
    this.conversations.set(record.conversationId, record);
    return Promise.resolve(cloneConversation(record));
  }

  public findOwnedConversation(params: {
    conversationId: string;
    tenantId: string;
    userId: string;
  }): Promise<AssistantConversationRecord | null> {
    const record = this.conversations.get(params.conversationId);
    if (!record) {
      return Promise.resolve(null);
    }

    if (record.tenantId !== params.tenantId || record.userId !== params.userId) {
      return Promise.resolve(null);
    }

    return Promise.resolve(cloneConversation(record));
  }

  public listOwnedConversations(params: {
    tenantId: string;
    userId: string;
    limit: number;
  }): Promise<AssistantConversationRecord[]> {
    const records = [...this.conversations.values()]
      .filter((record) => record.tenantId === params.tenantId && record.userId === params.userId)
      .sort((left, right) => right.updatedAt.getTime() - left.updatedAt.getTime())
      .slice(0, params.limit)
      .map((record) => cloneConversation(record));
    return Promise.resolve(records);
  }

  public findConversationByTenant(params: {
    conversationId: string;
    tenantId: string;
  }): Promise<AssistantConversationRecord | null> {
    const record = this.conversations.get(params.conversationId);
    if (!record || record.tenantId !== params.tenantId) {
      return Promise.resolve(null);
    }

    return Promise.resolve(cloneConversation(record));
  }

  public listTenantConversations(params: {
    tenantId: string;
    page: number;
    pageSize: number;
    limit?: number;
    userId?: string;
    userIds?: string[];
    status?: 'active' | 'pending_confirmation';
    from?: Date;
    to?: Date;
    search?: string;
  }): Promise<{ items: AssistantConversationRecord[]; total: number }> {
    const search = params.search?.trim().toLowerCase();
    const filtered = [...this.conversations.values()]
      .filter((record) => record.tenantId === params.tenantId)
      .filter((record) => (params.userId ? record.userId === params.userId : true))
      .filter((record) =>
        params.userIds && params.userIds.length > 0
          ? params.userIds.includes(record.userId)
          : true,
      )
      .filter((record) => (params.status ? record.status === params.status : true))
      .filter((record) => (params.from ? record.updatedAt >= params.from : true))
      .filter((record) => (params.to ? record.updatedAt <= params.to : true))
      .filter((record) =>
        search
          ? record.title.toLowerCase().includes(search) ||
            record.messages.some((message) => message.text.toLowerCase().includes(search))
          : true,
      )
      .sort((left, right) => right.updatedAt.getTime() - left.updatedAt.getTime());
    const effectivePageSize = params.limit ?? params.pageSize;
    const start = (params.page - 1) * effectivePageSize;

    return Promise.resolve({
      items: filtered
        .slice(start, start + effectivePageSize)
        .map((record) => cloneConversation(record)),
      total: filtered.length,
    });
  }

  public appendMessage(params: {
    conversationId: string;
    tenantId: string;
    userId: string;
    message: AssistantConversationRecord['messages'][number];
  }): Promise<void> {
    const record = this.conversations.get(params.conversationId);
    if (!record) {
      return Promise.resolve();
    }

    if (record.tenantId !== params.tenantId || record.userId !== params.userId) {
      return Promise.resolve();
    }

    record.messages = [...record.messages, params.message];
    record.updatedAt = new Date();
    return Promise.resolve();
  }

  public updateStatus(params: {
    conversationId: string;
    tenantId: string;
    userId: string;
    status: 'active' | 'pending_confirmation';
  }): Promise<void> {
    const record = this.conversations.get(params.conversationId);
    if (!record) {
      return Promise.resolve();
    }

    if (record.tenantId !== params.tenantId || record.userId !== params.userId) {
      return Promise.resolve();
    }

    record.status = params.status;
    record.updatedAt = new Date();
    return Promise.resolve();
  }
}

export class InMemoryAssistantPendingActionRepository implements AssistantPendingActionRepository {
  private readonly actions = new Map<string, AssistantPendingActionRecord>();

  public create(action: AssistantPendingActionRecord): Promise<void> {
    this.actions.set(action.actionId, { ...action });
    return Promise.resolve();
  }

  public findOwnedPendingAction(params: {
    actionId: string;
    tenantId: string;
    userId: string;
  }): Promise<AssistantPendingActionRecord | null> {
    const action = this.actions.get(params.actionId);
    if (!action) {
      return Promise.resolve(null);
    }

    if (action.tenantId !== params.tenantId || action.userId !== params.userId) {
      return Promise.resolve(null);
    }

    return Promise.resolve({ ...action });
  }

  public markConfirmed(params: {
    actionId: string;
    tenantId: string;
    userId: string;
    consumedAt: Date;
  }): Promise<boolean> {
    const current = this.actions.get(params.actionId);
    if (!current) {
      return Promise.resolve(false);
    }

    if (current.tenantId !== params.tenantId || current.userId !== params.userId) {
      return Promise.resolve(false);
    }

    if (current.status !== 'processing') {
      return Promise.resolve(false);
    }

    current.status = 'confirmed';
    current.consumedAt = params.consumedAt;
    current.updatedAt = params.consumedAt;
    return Promise.resolve(true);
  }

  public markProcessing(params: {
    actionId: string;
    tenantId: string;
    userId: string;
    updatedAt: Date;
  }): Promise<boolean> {
    const current = this.actions.get(params.actionId);
    if (!current) {
      return Promise.resolve(false);
    }

    if (current.tenantId !== params.tenantId || current.userId !== params.userId) {
      return Promise.resolve(false);
    }

    if (current.status !== 'pending' && current.status !== 'failed') {
      return Promise.resolve(false);
    }

    current.status = 'processing';
    current.updatedAt = params.updatedAt;
    return Promise.resolve(true);
  }

  public markPending(params: {
    actionId: string;
    tenantId: string;
    userId: string;
    updatedAt: Date;
  }): Promise<boolean> {
    const current = this.actions.get(params.actionId);
    if (!current) {
      return Promise.resolve(false);
    }

    if (current.tenantId !== params.tenantId || current.userId !== params.userId) {
      return Promise.resolve(false);
    }

    if (current.status !== 'processing') {
      return Promise.resolve(false);
    }

    current.status = 'pending';
    current.updatedAt = params.updatedAt;
    return Promise.resolve(true);
  }
}

export class InMemoryAssistantAuditRepository implements AssistantAuditRepository {
  public readonly events: AssistantAuditEventRecord[] = [];

  public create(event: AssistantAuditEventRecord): Promise<void> {
    this.events.push({ ...event });
    return Promise.resolve();
  }

  public list(params: {
    tenantId: string;
    conversationId?: string;
    userId?: string;
    eventType?: AssistantAuditEventRecord['eventType'];
    page: number;
    pageSize: number;
  }): Promise<{ items: AssistantAuditEventRecord[]; total: number }> {
    const filtered = this.events
      .filter((event) => event.tenantId === params.tenantId)
      .filter((event) => (params.conversationId ? event.conversationId === params.conversationId : true))
      .filter((event) => (params.userId ? event.userId === params.userId : true))
      .filter((event) => (params.eventType ? event.eventType === params.eventType : true))
      .sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime());

    const start = (params.page - 1) * params.pageSize;
    return Promise.resolve({
      items: filtered.slice(start, start + params.pageSize).map((event) => ({ ...event })),
      total: filtered.length,
    });
  }
}

export class InMemoryAssistantLlmCallRepository implements AssistantLlmCallRepository {
  public readonly records: AssistantLlmCallRecord[] = [];

  public create(record: AssistantLlmCallRecord): Promise<void> {
    this.records.push({ ...record });
    return Promise.resolve();
  }

  public list(params: {
    tenantId: string;
    conversationId?: string;
    userId?: string;
    from?: Date;
    to?: Date;
    status?: 'success' | 'failed';
    page: number;
    pageSize: number;
  }): Promise<{ items: AssistantLlmCallRecord[]; total: number }> {
    const filtered = this.records.filter((record) => {
      if (record.tenantId !== params.tenantId) return false;
      if (params.conversationId && record.conversationId !== params.conversationId) return false;
      if (params.userId && record.userId !== params.userId) return false;
      if (params.from && record.createdAt < params.from) return false;
      if (params.to && record.createdAt > params.to) return false;
      if (params.status && (params.status === 'failed') !== Boolean(record.error)) return false;
      return true;
    });
    const start = (params.page - 1) * params.pageSize;
    return Promise.resolve({
      items: filtered.slice(start, start + params.pageSize).map((record) => ({ ...record })),
      total: filtered.length,
    });
  }
}

export class InMemoryAssistantReviewRepository implements AssistantReviewRepository {
  public readonly records: AssistantReviewRecord[] = [];

  public create(record: AssistantReviewRecord): Promise<void> {
    this.records.push({ ...record });
    return Promise.resolve();
  }

  public listByTenant(params: {
    tenantId: string;
    conversationId?: string;
    verdict?: 'correct' | 'incorrect';
    page: number;
    pageSize: number;
  }): Promise<{ items: AssistantReviewRecord[]; total: number }> {
    const filtered = this.records
      .filter((record) => record.tenantId === params.tenantId)
      .filter((record) => (params.conversationId ? record.conversationId === params.conversationId : true))
      .filter((record) => (params.verdict ? record.verdict === params.verdict : true))
      .sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime());
    const start = (params.page - 1) * params.pageSize;
    return Promise.resolve({
      items: filtered.slice(start, start + params.pageSize).map((record) => ({ ...record })),
      total: filtered.length,
    });
  }
}

export class InMemoryApprovedAnswerRepository implements ApprovedAnswerRepository {
  public readonly records = new Map<string, ApprovedAnswerRecord>();

  public upsert(record: ApprovedAnswerRecord): Promise<void> {
    this.records.set(`${record.tenantId}:${record.normalizedQuestion}`, { ...record });
    return Promise.resolve();
  }

  public findByNormalizedQuestion(params: {
    tenantId: string;
    normalizedQuestion: string;
  }): Promise<ApprovedAnswerRecord | null> {
    return Promise.resolve(
      this.records.get(`${params.tenantId}:${params.normalizedQuestion}`) ?? null,
    );
  }

  public listByTenant(params: {
    tenantId: string;
    search?: string;
    page: number;
    pageSize: number;
  }): Promise<{ items: ApprovedAnswerRecord[]; total: number }> {
    const search = params.search?.trim().toLowerCase();
    const filtered = [...this.records.values()]
      .filter((record) => record.tenantId === params.tenantId)
      .filter((record) =>
        search
          ? record.question.toLowerCase().includes(search) ||
            record.answer.toLowerCase().includes(search)
          : true,
      )
      .sort((left, right) => right.updatedAt.getTime() - left.updatedAt.getTime());
    const start = (params.page - 1) * params.pageSize;
    return Promise.resolve({
      items: filtered.slice(start, start + params.pageSize).map((record) => ({ ...record })),
      total: filtered.length,
    });
  }
}

function cloneConversation(record: AssistantConversationRecord): AssistantConversationRecord {
  return {
    ...record,
    messages: [...record.messages],
    createdAt: new Date(record.createdAt),
    updatedAt: new Date(record.updatedAt),
  };
}
