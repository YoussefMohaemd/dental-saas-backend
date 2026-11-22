import { model, models, Schema, type InferSchemaType, type Model } from 'mongoose';

import { objectIdRef } from '../../../../../shared/infrastructure/persistence/mongoose/shared-schema';

const assistantReviewSchema = new Schema(
  {
    reviewId: { type: String, required: true, unique: true, trim: true },
    tenantId: objectIdRef('Tenant'),
    conversationId: { type: String, required: true, trim: true },
    messageId: { type: String, required: true, trim: true },
    reviewerUserId: objectIdRef('User'),
    verdict: { type: String, enum: ['correct', 'incorrect'], required: true },
    reason: { type: String, trim: true },
    correctedReply: { type: String, trim: true },
  },
  {
    timestamps: true,
    versionKey: false,
    minimize: false,
    collection: 'assistant_reviews',
  },
);

assistantReviewSchema.index({ tenantId: 1, conversationId: 1, createdAt: -1 });
assistantReviewSchema.index({ tenantId: 1, verdict: 1, createdAt: -1 });

export type AssistantReviewPersistence = InferSchemaType<typeof assistantReviewSchema>;

export const AssistantReviewModel: Model<AssistantReviewPersistence> =
  (models.AssistantReview as Model<AssistantReviewPersistence> | undefined) ??
  model<AssistantReviewPersistence>('AssistantReview', assistantReviewSchema);
