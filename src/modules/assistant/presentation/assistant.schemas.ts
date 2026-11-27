import { z } from 'zod';

export const assistantConversationIdParamSchema = z.object({
  conversationId: z.string().uuid(),
});

export const assistantActionIdParamSchema = z.object({
  actionId: z.string().uuid(),
});

export const assistantCreateConversationBodySchema = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

export const assistantListConversationsQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).optional(),
  })
  .strict();

export const assistantMessageBodySchema = z
  .object({
    content: z.string().trim().min(1).max(4_000),
    languageHint: z.enum(['ar', 'en']).optional(),
  })
  .strict();

export const assistantConfirmBodySchema = z
  .object({
    confirmationToken: z.string().trim().min(16).max(256),
  })
  .strict();

export const assistantLlmCallsQuerySchema = z
  .object({
    conversationId: z.string().trim().min(1).optional(),
    userId: z.string().trim().min(1).optional(),
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
    status: z.enum(['success', 'failed']).optional(),
    page: z.coerce.number().int().min(1).max(100_000).optional(),
    pageSize: z.coerce.number().int().min(1).max(100).optional(),
  })
  .strict();

export const assistantLookupQuerySchema = z
  .object({
    q: z.string().trim().min(1).max(120),
    clinicId: z.string().trim().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(20).default(10),
  })
  .strict();

export const assistantLookupKindParamSchema = z.object({
  kind: z.enum(['patients', 'doctors', 'clinics', 'services', 'orders']),
});

export const assistantTranscribeQuerySchema = z
  .object({
    language: z.enum(['ar', 'en']).optional(),
  })
  .strict();

export const assistantAdminListConversationsQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(100_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(30),
    userId: z.string().trim().min(1).optional(),
    userSearch: z.string().trim().min(1).max(120).optional(),
    status: z.enum(['active', 'pending_confirmation']).optional(),
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
    search: z.string().trim().min(1).max(200).optional(),
  })
  .strict();

export const assistantAdminAuditQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(100_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
    conversationId: z.string().trim().min(1).optional(),
    userId: z.string().trim().min(1).optional(),
    eventType: z.string().trim().min(1).optional(),
  })
  .strict();

export const assistantAdminReviewBodySchema = z
  .object({
    conversationId: z.string().trim().min(1),
    messageId: z.string().trim().min(1),
    verdict: z.enum(['correct', 'incorrect']),
    reason: z.string().trim().max(2_000).optional(),
    correctedReply: z.string().trim().max(20_000).optional(),
    approvedQuestion: z.string().trim().max(2_000).optional(),
  })
  .refine((input) => (input.verdict === 'incorrect' ? Boolean(input.correctedReply?.trim()) : true), {
    message: 'correctedReply is required when verdict is incorrect',
    path: ['correctedReply'],
  })
  .strict();

export const assistantAdminReviewsQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(100_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
    conversationId: z.string().trim().min(1).optional(),
    verdict: z.enum(['correct', 'incorrect']).optional(),
  })
  .strict();

export const assistantAdminApprovedAnswersQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(100_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
    search: z.string().trim().min(1).max(2_000).optional(),
  })
  .strict();

export const assistantAdminCompanyProfileSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    about: z.string().trim().max(5_000).default(''),
    email: z.string().trim().max(320).default(''),
    phone: z.string().trim().max(120).default(''),
    address: z.string().trim().max(600).default(''),
    workingHours: z.string().trim().max(600).default(''),
    submissionStandards: z.array(z.string().trim().min(1).max(500)).max(30).default([]),
  })
  .strict();

export const assistantAdminServiceBodySchema = z
  .object({
    serviceId: z.string().trim().min(1).max(120),
    name: z.string().trim().min(1).max(200),
    description: z.string().trim().max(2_000).default(''),
    basePrice: z.coerce.number().min(0).max(1_000_000_000),
    turnaroundDays: z.coerce.number().int().min(0).max(3650),
    scanRequirements: z.array(z.string().trim().min(1).max(500)).max(30).default([]),
    isActive: z.boolean().default(true),
    sortOrder: z.coerce.number().int().min(0).max(10_000).default(0),
  })
  .strict();

export const assistantAdminCatalogServicesQuerySchema = z
  .object({
    includeInactive: z.coerce.boolean().default(false),
  })
  .strict();
