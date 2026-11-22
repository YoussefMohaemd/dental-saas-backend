import {
  type AssistantCompanyProfileRecord,
  type AssistantServiceRecord,
} from './assistant-catalog';

export interface AssistantCatalogServiceInput {
  serviceId: string;
  name: string;
  description: string;
  basePrice: number;
  turnaroundDays: number;
  scanRequirements: string[];
  isActive: boolean;
  sortOrder: number;
}

export interface AssistantCatalogManagerRepository {
  listServices(tenantId: string, includeInactive?: boolean): Promise<AssistantServiceRecord[]>;
  getCompanyProfile(tenantId: string): Promise<AssistantCompanyProfileRecord | null>;
  upsertCompanyProfile(
    tenantId: string,
    profile: AssistantCompanyProfileRecord,
  ): Promise<void>;
  upsertService(tenantId: string, service: AssistantCatalogServiceInput): Promise<void>;
  deactivateService(tenantId: string, serviceId: string): Promise<void>;
}
