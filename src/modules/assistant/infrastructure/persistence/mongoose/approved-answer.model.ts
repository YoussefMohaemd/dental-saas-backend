import { model, models, Schema, type InferSchemaType, type Model } from 'mongoose';

import { objectIdRef } from '../../../../../shared/infrastructure/persistence/mongoose/shared-schema';

const approvedAnswerSchema = new Schema(
  {
    answerId: { type: String, required: true, trim: true },
    tenantId: objectIdRef('Tenant'),
    normalizedQuestion: { type: String, required: true, trim: true },
    question: { type: String, required: true, trim: true },
    answer: { type: String, required: true, trim: true },
    sourceReviewId: { type: String, trim: true },
    createdByUserId: objectIdRef('User'),
  },
  {
    timestamps: true,
    versionKey: false,
    minimize: false,
    collection: 'assistant_approved_answers',
  },
);

approvedAnswerSchema.index({ tenantId: 1, normalizedQuestion: 1 }, { unique: true });
approvedAnswerSchema.index({ tenantId: 1, updatedAt: -1 });

export type ApprovedAnswerPersistence = InferSchemaType<typeof approvedAnswerSchema>;

export const ApprovedAnswerModel: Model<ApprovedAnswerPersistence> =
  (models.ApprovedAnswer as Model<ApprovedAnswerPersistence> | undefined) ??
  model<ApprovedAnswerPersistence>('ApprovedAnswer', approvedAnswerSchema);
