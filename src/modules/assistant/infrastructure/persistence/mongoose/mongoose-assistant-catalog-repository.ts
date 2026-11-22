import { Types } from 'mongoose';

import {
  type AssistantCatalogRepository,
  type AssistantCompanyProfileRecord,
  type AssistantServiceRecord,
} from '../../../application/assistant-catalog';
import { type AssistantCatalogManagerRepository } from '../../../application/assistant-catalog-manager';
import { AssistantCompanyProfileModel } from './assistant-company-profile.model';
import { AssistantServiceCatalogModel } from './assistant-service-catalog.model';

export class MongooseAssistantCatalogRepository
  implements AssistantCatalogRepository, AssistantCatalogManagerRepository
{
  public async listServices(
    tenantId: string,
    includeInactive = false,
  ): Promise<AssistantServiceRecord[]> {
    const rows = await AssistantServiceCatalogModel.find({
      tenantId: new Types.ObjectId(tenantId),
      ...(includeInactive ? {} : { isActive: true }),
    })
      .sort({ sortOrder: 1, name: 1 })
      .lean()
      .exec();

    return rows.map((row) => ({
      serviceId: row.serviceId,
      name: row.name,
      description: row.description ?? '',
      basePrice: row.basePrice,
      turnaroundDays: row.turnaroundDays,
      scanRequirements: [...(row.scanRequirements ?? [])],
      isActive: row.isActive ?? true,
      sortOrder: row.sortOrder ?? 0,
    }));
  }

  public async getCompanyProfile(tenantId: string): Promise<AssistantCompanyProfileRecord | null> {
    const row = await AssistantCompanyProfileModel.findOne({
      tenantId: new Types.ObjectId(tenantId),
    })
      .lean()
      .exec();

    if (!row) {
      return null;
    }

    return {
      name: row.name,
      about: row.about ?? '',
      email: row.email ?? '',
      phone: row.phone ?? '',
      address: row.address ?? '',
      workingHours: row.workingHours ?? '',
      submissionStandards: [...(row.submissionStandards ?? [])],
    };
  }

  public async upsertCompanyProfile(
    tenantId: string,
    profile: AssistantCompanyProfileRecord,
  ): Promise<void> {
    await AssistantCompanyProfileModel.updateOne(
      { tenantId: new Types.ObjectId(tenantId) },
      { $set: { ...profile, tenantId: new Types.ObjectId(tenantId) } },
      { upsert: true },
    ).exec();
  }

  public async upsertService(
    tenantId: string,
    service: {
      serviceId: string;
      name: string;
      description: string;
      basePrice: number;
      turnaroundDays: number;
      scanRequirements: string[];
      isActive: boolean;
      sortOrder: number;
    },
  ): Promise<void> {
    await AssistantServiceCatalogModel.updateOne(
      { tenantId: new Types.ObjectId(tenantId), serviceId: service.serviceId },
      {
        $set: {
          tenantId: new Types.ObjectId(tenantId),
          serviceId: service.serviceId,
          name: service.name,
          description: service.description,
          basePrice: service.basePrice,
          turnaroundDays: service.turnaroundDays,
          scanRequirements: service.scanRequirements,
          isActive: service.isActive,
          sortOrder: service.sortOrder,
        },
      },
      { upsert: true },
    ).exec();
  }

  public async deactivateService(tenantId: string, serviceId: string): Promise<void> {
    await AssistantServiceCatalogModel.updateOne(
      { tenantId: new Types.ObjectId(tenantId), serviceId },
      { $set: { isActive: false } },
    ).exec();
  }
}
