import express, { Router } from 'express';

import { assistantRateLimit } from '../../../middleware/assistant-rate-limit';
import { requireAnyCapability } from '../../auth/presentation/auth.middleware';
import {
  createAssistantAdminService,
  createAssistantLookupService,
  createAssistantService,
  createTranscriptionService,
} from '../application/assistant-service-factory';
import { AssistantController } from './assistant.controller';

const assistantRouter = Router();
const assistantService = createAssistantService();
const assistantController = new AssistantController(
  assistantService,
  createAssistantLookupService(),
  createTranscriptionService(),
  createAssistantAdminService(),
);
const transcribeRawBodyParser = express.raw({
  type: ['audio/*', 'video/webm'],
  limit: '5mb',
});

assistantRouter.use('/assistant', assistantRateLimit);
assistantRouter.use('/ai', assistantRateLimit);
assistantRouter.get('/assistant/suggestions', assistantController.getSuggestions);
assistantRouter.get('/assistant/lookup/:kind', assistantController.lookup);
assistantRouter.get('/assistant/conversations', assistantController.listConversations);
assistantRouter.post('/assistant/conversations', assistantController.createConversation);
assistantRouter.get('/assistant/conversations/:conversationId', assistantController.getConversation);
assistantRouter.post('/assistant/conversations/:conversationId/messages', assistantController.postMessage);
assistantRouter.post('/assistant/actions/:actionId/confirm', assistantController.confirmAction);
assistantRouter.post('/assistant/transcribe', transcribeRawBodyParser, assistantController.transcribe);
assistantRouter.get(
  '/assistant/admin/llm-calls',
  requireAnyCapability(['assistant.audit.read']),
  assistantController.listLlmCalls,
);
assistantRouter.get(
  '/assistant/admin/conversations',
  requireAnyCapability(['assistant.conversations.review']),
  assistantController.listAdminConversations,
);
assistantRouter.get(
  '/assistant/admin/conversations/:conversationId',
  requireAnyCapability(['assistant.conversations.review']),
  assistantController.getAdminConversation,
);
assistantRouter.get(
  '/assistant/admin/audit-events',
  requireAnyCapability(['assistant.conversations.review']),
  assistantController.listAdminAuditEvents,
);
assistantRouter.post(
  '/assistant/admin/reviews',
  requireAnyCapability(['assistant.conversations.review']),
  assistantController.createAdminReview,
);
assistantRouter.get(
  '/assistant/admin/reviews',
  requireAnyCapability(['assistant.conversations.review']),
  assistantController.listAdminReviews,
);
assistantRouter.get(
  '/assistant/admin/approved-answers',
  requireAnyCapability(['assistant.conversations.review']),
  assistantController.listAdminApprovedAnswers,
);
assistantRouter.get(
  '/assistant/admin/catalog/company-profile',
  requireAnyCapability(['assistant.catalog.manage']),
  assistantController.getAdminCompanyProfile,
);
assistantRouter.put(
  '/assistant/admin/catalog/company-profile',
  requireAnyCapability(['assistant.catalog.manage']),
  assistantController.updateAdminCompanyProfile,
);
assistantRouter.get(
  '/assistant/admin/catalog/services',
  requireAnyCapability(['assistant.catalog.manage']),
  assistantController.listAdminCatalogServices,
);
assistantRouter.post(
  '/assistant/admin/catalog/services',
  requireAnyCapability(['assistant.catalog.manage']),
  assistantController.upsertAdminCatalogService,
);
assistantRouter.put(
  '/assistant/admin/catalog/services/:serviceId',
  requireAnyCapability(['assistant.catalog.manage']),
  assistantController.upsertAdminCatalogService,
);
assistantRouter.delete(
  '/assistant/admin/catalog/services/:serviceId',
  requireAnyCapability(['assistant.catalog.manage']),
  assistantController.deactivateAdminCatalogService,
);
assistantRouter.get('/ai/suggestions', assistantController.getSuggestions);
assistantRouter.get('/ai/lookup/:kind', assistantController.lookup);
assistantRouter.get('/ai/conversations', assistantController.listConversations);
assistantRouter.post('/ai/conversations', assistantController.createConversation);
assistantRouter.get('/ai/conversations/:conversationId', assistantController.getConversation);
assistantRouter.post('/ai/conversations/:conversationId/messages', assistantController.postMessage);
assistantRouter.post('/ai/actions/:actionId/confirm', assistantController.confirmAction);
assistantRouter.post('/ai/transcribe', transcribeRawBodyParser, assistantController.transcribe);
assistantRouter.get(
  '/ai/admin/llm-calls',
  requireAnyCapability(['assistant.audit.read']),
  assistantController.listLlmCalls,
);
assistantRouter.get(
  '/ai/admin/conversations',
  requireAnyCapability(['assistant.conversations.review']),
  assistantController.listAdminConversations,
);
assistantRouter.get(
  '/ai/admin/conversations/:conversationId',
  requireAnyCapability(['assistant.conversations.review']),
  assistantController.getAdminConversation,
);
assistantRouter.get(
  '/ai/admin/audit-events',
  requireAnyCapability(['assistant.conversations.review']),
  assistantController.listAdminAuditEvents,
);
assistantRouter.post(
  '/ai/admin/reviews',
  requireAnyCapability(['assistant.conversations.review']),
  assistantController.createAdminReview,
);
assistantRouter.get(
  '/ai/admin/reviews',
  requireAnyCapability(['assistant.conversations.review']),
  assistantController.listAdminReviews,
);
assistantRouter.get(
  '/ai/admin/approved-answers',
  requireAnyCapability(['assistant.conversations.review']),
  assistantController.listAdminApprovedAnswers,
);
assistantRouter.get(
  '/ai/admin/catalog/company-profile',
  requireAnyCapability(['assistant.catalog.manage']),
  assistantController.getAdminCompanyProfile,
);
assistantRouter.put(
  '/ai/admin/catalog/company-profile',
  requireAnyCapability(['assistant.catalog.manage']),
  assistantController.updateAdminCompanyProfile,
);
assistantRouter.get(
  '/ai/admin/catalog/services',
  requireAnyCapability(['assistant.catalog.manage']),
  assistantController.listAdminCatalogServices,
);
assistantRouter.post(
  '/ai/admin/catalog/services',
  requireAnyCapability(['assistant.catalog.manage']),
  assistantController.upsertAdminCatalogService,
);
assistantRouter.put(
  '/ai/admin/catalog/services/:serviceId',
  requireAnyCapability(['assistant.catalog.manage']),
  assistantController.upsertAdminCatalogService,
);
assistantRouter.delete(
  '/ai/admin/catalog/services/:serviceId',
  requireAnyCapability(['assistant.catalog.manage']),
  assistantController.deactivateAdminCatalogService,
);

export { assistantRouter };
