import { z } from 'zod';

import { type PaginationQuery } from '../../../shared/application/contracts/pagination';
import {
  APPLICATION_ERROR_CODES,
  ApplicationError,
} from '../../../shared/application/errors/application-error';
import { type DataVisibilityScope } from '../../../shared/application/contracts/data-scope';
import { type ClinicService } from '../../clinics/application/clinic-service';
import { type DoctorService } from '../../doctors/application/doctor-service';
import {
  createClinicBodySchema,
  updateClinicBodySchema,
} from '../../clinics/presentation/clinics.schemas';
import {
  createDoctorBodySchema,
  updateDoctorBodySchema,
} from '../../doctors/presentation/doctors.schemas';
import {
  createPatientBodySchema,
  updatePatientBodySchema,
} from '../../patients/presentation/patients.schemas';
import { type OrdersService } from '../../orders/application/orders-service';
import { type PatientService } from '../../patients/application/patient-service';
import {
  type ArchType,
  ORDER_DURATION_VALUES,
  ORDER_LIST_SORT_FIELDS,
  ORDER_STATUS_VALUES,
  type OrderUpdatePayload,
  type RestorativeType,
} from '../../orders/domain/order';
import { type SubOrderWritePayload } from '../../orders/domain/sub-order';
import { type AssistantCatalogRepository } from './assistant-catalog';
import { type AssistantPlanAction, type AssistantToolDefinition } from '../domain/assistant.types';
import {
  matchesBilingualEntityName,
  matchesBilingualText,
} from '../../../shared/application/text/bilingual-search';
import { rankOrderCandidates, type OrderListItem } from './order-resolver';

export interface AssistantActionExecutionSummary {
  actionId: string;
  tool: string;
  status: 'executed' | 'failed';
  result?: unknown;
  error?: string;
}

interface AssistantActionExecutorDependencies {
  ordersService: OrdersService;
  patientService: PatientService;
  doctorService: DoctorService;
  clinicService: ClinicService;
  catalogRepository: AssistantCatalogRepository;
}

interface AssistantExecutionContext {
  scope: DataVisibilityScope;
  tenantId: string;
}

interface AssistantServiceRowInput {
  serviceId?: string | undefined;
  serviceName?: string | undefined;
  serviceDetails: Record<string, string>;
  serviceForm: Record<string, string>;
  selectedTeeth: number[];
  scanRequirements: string[];
  fileReferences: string[];
}

interface AssistantServiceRow extends Omit<AssistantServiceRowInput, 'serviceId' | 'serviceName'> {
  serviceId: string;
}

type UpdateOrderServicesMode = 'add' | 'replace';

const emptyArgsSchema = z.object({}).strict();

const searchClinicsArgsSchema = z
  .object({
    search: z.string().trim().min(1).optional(),
    page: z.coerce.number().int().min(1).optional(),
    pageSize: z.coerce.number().int().min(1).max(100).optional(),
  })
  .strict();

const searchDoctorsArgsSchema = z
  .object({
    search: z.string().trim().min(1).optional(),
    clinicId: z.string().trim().min(1).optional(),
    page: z.coerce.number().int().min(1).optional(),
    pageSize: z.coerce.number().int().min(1).max(100).optional(),
  })
  .strict();

const createEntityArgsSchema = z
  .object({
    payload: z.record(z.string(), z.unknown()),
  })
  .strict();

const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

const searchOrdersArgsSchema = z
  .object({
    search: z.string().trim().min(1).optional(),
    patientName: z.string().trim().min(1).optional(),
    doctorName: z.string().trim().min(1).optional(),
    clinicName: z.string().trim().min(1).optional(),
    page: z.coerce.number().int().min(1).optional(),
    pageSize: z.coerce.number().int().min(1).max(100).optional(),
    sortBy: z.enum(ORDER_LIST_SORT_FIELDS).default('createdAt'),
    sortDirection: z.enum(['asc', 'desc']).default('desc'),
    status: z.array(z.enum(ORDER_STATUS_VALUES)).default([]),
    duration: z.enum(ORDER_DURATION_VALUES).optional(),
    service: z.array(z.string().trim().min(1)).default([]),
    overdue: z.boolean().optional(),
  })
  .strict();

const REPORT_PERIOD_VALUES = [
  'today',
  'this_week',
  'this_month',
  'last_month',
  'this_year',
  'last_30_days',
  'all_time',
] as const;

const generateReportArgsSchema = z
  .object({
    period: z.enum(REPORT_PERIOD_VALUES).default('this_month'),
    from: z.string().trim().min(1).optional(),
    to: z.string().trim().min(1).optional(),
    doctorName: z.string().trim().min(1).optional(),
    clinicName: z.string().trim().min(1).optional(),
    patientName: z.string().trim().min(1).optional(),
    status: z.array(z.enum(ORDER_STATUS_VALUES)).default([]),
    groupBy: z.enum(['doctor', 'clinic', 'status', 'restoration']).optional(),
  })
  .strict();

function resolveReportWindow(
  args: {
    period: (typeof REPORT_PERIOD_VALUES)[number];
    from?: string | undefined;
    to?: string | undefined;
  },
  now: Date,
): { from?: Date; to?: Date; label: string } {
  if (args.from !== undefined || args.to !== undefined) {
    const from = args.from !== undefined ? new Date(args.from) : undefined;
    const to = args.to !== undefined ? new Date(args.to) : undefined;
    if ((from && Number.isNaN(from.getTime())) || (to && Number.isNaN(to.getTime()))) {
      throw new ApplicationError({
        message: 'from/to must be valid dates (YYYY-MM-DD)',
        statusCode: 400,
        code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
        expose: true,
      });
    }
    if (to) {
      to.setHours(23, 59, 59, 999);
    }
    return {
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
      label: `${args.from ?? '…'} → ${args.to ?? '…'}`,
    };
  }

  const startOfDay = new Date(now);
  startOfDay.setHours(0, 0, 0, 0);
  switch (args.period) {
    case 'today':
      return { from: startOfDay, to: now, label: 'today' };
    case 'this_week': {
      const from = new Date(startOfDay);
      from.setDate(from.getDate() - from.getDay());
      return { from, to: now, label: 'this week' };
    }
    case 'this_month':
      return {
        from: new Date(now.getFullYear(), now.getMonth(), 1),
        to: now,
        label: 'this month',
      };
    case 'last_month':
      return {
        from: new Date(now.getFullYear(), now.getMonth() - 1, 1),
        to: new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999),
        label: 'last month',
      };
    case 'this_year':
      return { from: new Date(now.getFullYear(), 0, 1), to: now, label: 'this year' };
    case 'last_30_days': {
      const from = new Date(startOfDay);
      from.setDate(from.getDate() - 30);
      return { from, to: now, label: 'last 30 days' };
    }
    case 'all_time':
      return { label: 'all time' };
  }
}

interface ReportGroupRow {
  key: string;
  orders: number;
  revenue: number;
}

const OPEN_ORDER_STATUSES: Array<(typeof ORDER_STATUS_VALUES)[number]> = ORDER_STATUS_VALUES.filter(
  (status) => status !== 'Completed' && status !== 'Cancelled',
);

const getOrderDetailsArgsSchema = z
  .object({
    orderId: z.string().trim().min(1).optional(),
    patientName: z.string().trim().min(1).optional(),
  })
  .refine((value) => value.orderId !== undefined || value.patientName !== undefined, {
    message: 'orderId or patientName is required',
  })
  .strict();

const searchPatientsArgsSchema = z
  .object({
    search: z.string().trim().min(1).optional(),
    page: z.coerce.number().int().min(1).optional(),
    pageSize: z.coerce.number().int().min(1).max(100).optional(),
    sortBy: z
      .enum(['name', 'dob', 'gender', 'status', 'lastVisit', 'createdAt', 'updatedAt'])
      .default('createdAt'),
    sortDirection: z.enum(['asc', 'desc']).default('desc'),
    status: z.array(z.enum(['Active', 'Inactive'])).default([]),
  })
  .strict();

const getPatientDetailsArgsSchema = z
  .object({
    patientId: z.string().trim().min(1),
  })
  .strict();

const updateOrderArgsSchema = z
  .object({
    orderId: z.string().trim().min(1).optional(),
    patientName: z.string().trim().min(1).optional(),
    doctorName: z.string().trim().min(1).optional(),
    clinicName: z.string().trim().min(1).optional(),
    payload: z.record(z.string(), z.unknown()),
  })
  .refine((value) => value.orderId !== undefined || value.patientName !== undefined, {
    message: 'orderId or patientName is required',
  })
  .strict();

const updatePatientArgsSchema = z
  .object({
    patientId: z.string().trim().min(1).optional(),
    patientName: z.string().trim().min(1).optional(),
    payload: z.record(z.string(), z.unknown()),
  })
  .refine((value) => value.patientId !== undefined || value.patientName !== undefined, {
    message: 'patientId or patientName is required',
  })
  .strict();

const updateDoctorArgsSchema = z
  .object({
    doctorId: z.string().trim().min(1).optional(),
    doctorName: z.string().trim().min(1).optional(),
    payload: z.record(z.string(), z.unknown()),
  })
  .refine((value) => value.doctorId !== undefined || value.doctorName !== undefined, {
    message: 'doctorId or doctorName is required',
  })
  .strict();

const updateClinicArgsSchema = z
  .object({
    clinicId: z.string().trim().min(1).optional(),
    clinicName: z.string().trim().min(1).optional(),
    payload: z.record(z.string(), z.unknown()),
  })
  .refine((value) => value.clinicId !== undefined || value.clinicName !== undefined, {
    message: 'clinicId or clinicName is required',
  })
  .strict();
const objectIdRegex = /^[a-f0-9]{24}$/i;
const createPatientAssistantPayloadSchema = z
  .object({
    name: z.string().trim().min(1),
    dob: z.coerce.date(),
    gender: z.enum(['M', 'F']),
    phone: z.string().trim().min(1),
    email: z
      .string()
      .trim()
      .email()
      .transform((value) => value.toLowerCase()),
    clinicId: z.string().trim().min(1).optional(),
    clinicName: z.string().trim().min(1).optional(),
    clinicCity: z.string().trim().min(1).optional(),
    clinicAddress: z.string().trim().min(1).optional(),
    clinicPhone: z.string().trim().min(1).optional(),
    clinicEmail: z
      .string()
      .trim()
      .email()
      .transform((value) => value.toLowerCase())
      .optional(),
    accountManager: z.string().trim().min(1).optional(),
    doctorId: z.string().trim().min(1).optional(),
    doctorName: z.string().trim().min(1).optional(),
    doctorSpecialty: z.string().trim().min(1).optional(),
    doctorPhone: z.string().trim().min(1).optional(),
    doctorEmail: z
      .string()
      .trim()
      .email()
      .transform((value) => value.toLowerCase())
      .optional(),
    doctorGender: z.enum(['M', 'F']).optional(),
    status: z.enum(['Active', 'Inactive']).default('Active'),
    lastVisit: z.coerce.date().optional(),
  })
  .strict();

const createDoctorAssistantPayloadSchema = z
  .object({
    name: z.string().trim().min(1),
    gender: z.enum(['M', 'F']).optional(),
    specialty: z.string().trim().min(1),
    clinicId: z.string().trim().min(1).optional(),
    clinicName: z.string().trim().min(1).optional(),
    email: z.string().trim().email(),
    phone: z.string().trim().min(1),
    joinedDate: z.coerce.date(),
  })
  .refine((value) => value.clinicId !== undefined || value.clinicName !== undefined, {
    message: 'clinicId or clinicName is required',
  })
  .strict();

export class AssistantActionExecutor {
  public constructor(private readonly dependencies: AssistantActionExecutorDependencies) {}

  public async validateWriteActionDraft(input: {
    toolName: string;
    payload: Record<string, unknown>;
    context: AssistantExecutionContext;
  }): Promise<Record<string, unknown>> {
    if (containsDeleteOperation(input.toolName)) {
      throw new ApplicationError({
        message: 'Delete operations are blocked',
        statusCode: 403,
        code: APPLICATION_ERROR_CODES.FORBIDDEN,
        expose: true,
        details: { tool: input.toolName },
      });
    }

    if (input.toolName === 'update_order') {
      const normalized = await this.normalizeUpdateOrderArgs(input.payload, input.context);
      const payload = normalized.payload;
      if (Object.keys(payload).length === 0) {
        throw new ApplicationError({
          message: 'Update order payload must contain at least one field',
          statusCode: 400,
          code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
          expose: true,
        });
      }
      return normalized;
    }

    if (input.toolName === 'create_patient') {
      const args = this.parseStrictToolArgs(createEntityArgsSchema, input.payload, input.toolName);
      const payload = this.parseStrictToolArgs(
        createPatientAssistantPayloadSchema,
        args.payload,
        'create_patient.payload',
      );
      const { clinicId } = await this.resolveClinicForPatientPayload(payload, input.context.scope);
      const { doctorId } = await this.resolveDoctorForPatientPayload(
        payload,
        clinicId,
        input.context.scope,
      );
      this.parseStrictToolArgs(
        createPatientBodySchema,
        {
          name: payload.name,
          dob: payload.dob,
          gender: payload.gender,
          phone: payload.phone,
          email: payload.email,
          clinicId,
          doctorId,
          status: payload.status,
          lastVisit: payload.lastVisit ?? new Date(),
        },
        'create_patient.payload',
      );
      return input.payload;
    }

    if (input.toolName === 'create_doctor') {
      const args = this.parseStrictToolArgs(createEntityArgsSchema, input.payload, input.toolName);
      const payload = this.parseStrictToolArgs(
        createDoctorAssistantPayloadSchema,
        args.payload,
        'create_doctor.payload',
      );
      const clinicId = await this.resolveClinicId(
        payload.clinicId,
        payload.clinicName,
        input.context.scope,
      );
      const { clinicName: _clinicName, ...doctorPayload } = payload;
      this.parseStrictToolArgs(
        createDoctorBodySchema,
        { ...doctorPayload, clinicId },
        'create_doctor.payload',
      );
      return input.payload;
    }

    if (input.toolName === 'create_clinic') {
      const args = this.parseStrictToolArgs(createEntityArgsSchema, input.payload, input.toolName);
      const payload = normalizeSpokenClinicPayload(args.payload);
      this.parseStrictToolArgs(createClinicBodySchema, payload, 'create_clinic.payload');
      return { ...input.payload, payload };
    }

    if (input.toolName === 'update_patient') {
      const args = this.parseStrictToolArgs(updatePatientArgsSchema, input.payload, input.toolName);
      const payload = this.parseStrictToolArgs(
        updatePatientBodySchema,
        args.payload,
        'update_patient.payload',
      );
      if (Object.keys(payload).length === 0) {
        throw new ApplicationError({
          message: 'Update patient payload must contain at least one field',
          statusCode: 400,
          code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
          expose: true,
        });
      }
      return input.payload;
    }

    if (input.toolName === 'update_doctor') {
      const args = this.parseStrictToolArgs(updateDoctorArgsSchema, input.payload, input.toolName);
      const payload = this.parseStrictToolArgs(
        updateDoctorBodySchema,
        args.payload,
        'update_doctor.payload',
      );
      if (Object.keys(payload).length === 0) {
        throw new ApplicationError({
          message: 'Update doctor payload must contain at least one field',
          statusCode: 400,
          code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
          expose: true,
        });
      }
      return input.payload;
    }

    if (input.toolName === 'update_clinic') {
      const args = this.parseStrictToolArgs(updateClinicArgsSchema, input.payload, input.toolName);
      const payload = this.parseStrictToolArgs(
        updateClinicBodySchema,
        args.payload,
        'update_clinic.payload',
      );
      if (Object.keys(payload).length === 0) {
        throw new ApplicationError({
          message: 'Update clinic payload must contain at least one field',
          statusCode: 400,
          code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
          expose: true,
        });
      }
      return input.payload;
    }

    throw new ApplicationError({
      message: 'Write action is not supported by assistant executor',
      statusCode: 400,
      code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
      expose: true,
      details: { tool: input.toolName },
    });
  }

  public executeReadActions(
    actions: AssistantPlanAction[],
    toolByActionId: Map<string, AssistantToolDefinition>,
    context: AssistantExecutionContext,
  ): Promise<AssistantActionExecutionSummary[]> {
    const readActions = actions.filter((action) => {
      const tool = toolByActionId.get(action.id);
      return tool?.operationType === 'read';
    });

    return Promise.all(
      readActions.map(async (action): Promise<AssistantActionExecutionSummary> => {
        try {
          return await this.executeReadAction(action, context);
        } catch (error) {
          return {
            actionId: action.id,
            tool: action.tool,
            status: 'failed',
            error:
              error instanceof ApplicationError && error.expose
                ? error.message
                : 'The data could not be loaded.',
          };
        }
      }),
    );
  }

  public executeConfirmedWriteAction(input: {
    actionId: string;
    toolName: string;
    payload: Record<string, unknown>;
    context: AssistantExecutionContext;
  }): Promise<AssistantActionExecutionSummary> {
    if (containsDeleteOperation(input.toolName)) {
      throw new ApplicationError({
        message: 'Delete operations are blocked',
        statusCode: 403,
        code: APPLICATION_ERROR_CODES.FORBIDDEN,
        expose: true,
        details: { tool: input.toolName },
      });
    }

    if (input.toolName === 'update_order') {
      return this.executeUpdateOrder(input);
    }

    if (
      input.toolName === 'create_patient' ||
      input.toolName === 'create_doctor' ||
      input.toolName === 'create_clinic'
    ) {
      return this.executeCreateEntity(input);
    }

    if (
      input.toolName === 'update_patient' ||
      input.toolName === 'update_doctor' ||
      input.toolName === 'update_clinic'
    ) {
      return this.executeUpdateEntity(input);
    }

    throw new ApplicationError({
      message: 'Write action is not supported by assistant executor',
      statusCode: 400,
      code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
      expose: true,
      details: { tool: input.toolName },
    });
  }

  private async executeReadAction(
    action: AssistantPlanAction,
    context: AssistantExecutionContext,
  ): Promise<AssistantActionExecutionSummary> {
    if (action.tool === 'search_orders') {
      const args = this.parseStrictToolArgs(searchOrdersArgsSchema, action.arguments, action.tool);
      const search =
        args.search ?? args.patientName ?? args.doctorName ?? args.clinicName ?? undefined;
      const usesEntityNameFilter =
        args.patientName !== undefined ||
        args.doctorName !== undefined ||
        args.clinicName !== undefined;
      const pagination = this.resolvePagination({
        page: args.page,
        pageSize: args.overdue ? (args.pageSize ?? 100) : args.pageSize,
      });
      const query = {
        scope: context.scope,
        ...(search ? { search } : {}),
        sortBy: args.overdue ? ('dueDate' as const) : args.sortBy,
        sortDirection: args.overdue ? ('asc' as const) : args.sortDirection,
        statuses: args.overdue
          ? args.status.length > 0
            ? args.status.filter((status) => OPEN_ORDER_STATUSES.includes(status))
            : [...OPEN_ORDER_STATUSES]
          : args.status,
        ...(args.duration ? { duration: args.duration } : {}),
        serviceIds: await this.resolveAssistantServiceIds(args.service, context.tenantId),
      };

      const result =
        args.overdue || usesEntityNameFilter
          ? await this.listOrdersAcrossAllPages(query, {
              page: 1,
              pageSize: pagination.pageSize,
            })
          : await this.dependencies.ordersService.listOrders(query, pagination);

      const now = Date.now();
      const filteredByOverdue = result.items.filter((item) => {
        if (!args.overdue) {
          return true;
        }
        return new Date(item.dueDate).getTime() < now;
      });

      const items = args.patientName
        ? rankOrderCandidates(
            {
              query: search,
              patientName: args.patientName,
              doctorName: args.doctorName,
              clinicName: args.clinicName,
              exactPatientName: args.patientName !== undefined,
            },
            filteredByOverdue as OrderListItem[],
          ).items
        : filteredByOverdue.filter((item) => {
            if (args.doctorName && !matchesBilingualEntityName(args.doctorName, item.doctorName)) {
              return false;
            }
            if (args.clinicName && !matchesBilingualEntityName(args.clinicName, item.clinicName)) {
              return false;
            }
            return true;
          });

      const meta =
        args.overdue || usesEntityNameFilter
          ? {
              ...result.meta,
              page: pagination.page,
              pageSize: pagination.pageSize,
              totalItems: items.length,
              totalPages: Math.max(1, Math.ceil(items.length / Math.max(1, pagination.pageSize))),
            }
          : result.meta;

      return {
        actionId: action.id,
        tool: action.tool,
        status: 'executed',
        result: {
          items,
          meta: args.overdue
            ? {
                ...meta,
                overdueOnThisPage: items.length,
                overdueTotalItems: items.length,
              }
            : meta,
        },
      };
    }

    if (action.tool === 'generate_report') {
      const args = this.parseStrictToolArgs(
        generateReportArgsSchema,
        action.arguments,
        action.tool,
      );
      const window = resolveReportWindow(args, new Date());
      const entitySearch = args.patientName ?? args.doctorName ?? args.clinicName ?? undefined;
      const result = await this.listOrdersAcrossAllPages(
        {
          scope: context.scope,
          ...(entitySearch ? { search: entitySearch } : {}),
          sortBy: 'receivedAt' as const,
          sortDirection: 'desc' as const,
          statuses: args.status,
          serviceIds: [],
          ...(window.from ? { receivedFrom: window.from } : {}),
          ...(window.to ? { receivedTo: window.to } : {}),
        },
        { page: 1, pageSize: 100 },
      );

      const orders = result.items.filter((item) => {
        if (args.doctorName && !matchesBilingualEntityName(args.doctorName, item.doctorName)) {
          return false;
        }
        if (args.clinicName && !matchesBilingualEntityName(args.clinicName, item.clinicName)) {
          return false;
        }
        if (args.patientName && !matchesBilingualEntityName(args.patientName, item.patientName)) {
          return false;
        }
        return true;
      });

      const cancelled = orders.filter((order) => order.status === 'Cancelled');
      const active = orders.filter((order) => order.status !== 'Cancelled');
      const sum = (rows: typeof orders, pick: (row: (typeof orders)[number]) => number): number =>
        Math.round(rows.reduce((total, row) => total + pick(row), 0) * 100) / 100;
      const now = Date.now();
      const overdue = active.filter(
        (order) => order.status !== 'Completed' && new Date(order.dueDate).getTime() < now,
      );
      const revenue = sum(active, (order) => order.amount);
      const billedAmount = sum(
        active.filter((order) => order.billed),
        (order) => order.billedAmount ?? order.amount,
      );

      const groupKeyOf = (order: (typeof orders)[number]): string => {
        switch (args.groupBy) {
          case 'doctor':
            return order.doctorName || '—';
          case 'clinic':
            return order.clinicName || '—';
          case 'status':
            return order.status;
          case 'restoration':
            return order.restoration;
          default:
            return '';
        }
      };
      const groups = new Map<string, ReportGroupRow>();
      if (args.groupBy) {
        for (const order of active) {
          const key = groupKeyOf(order);
          const row = groups.get(key) ?? { key, orders: 0, revenue: 0 };
          row.orders += 1;
          row.revenue += order.amount;
          groups.set(key, row);
        }
      }

      const byStatus: Record<string, number> = {};
      for (const order of orders) {
        byStatus[order.status] = (byStatus[order.status] ?? 0) + 1;
      }

      return {
        actionId: action.id,
        tool: action.tool,
        status: 'executed',
        result: {
          period: window.label,
          filters: {
            ...(args.doctorName ? { doctor: args.doctorName } : {}),
            ...(args.clinicName ? { clinic: args.clinicName } : {}),
            ...(args.patientName ? { patient: args.patientName } : {}),
          },
          totals: {
            orders: orders.length,
            activeOrders: active.length,
            revenue,
            billedAmount,
            unbilledAmount: Math.round((revenue - billedAmount) * 100) / 100,
            averageOrderValue:
              active.length > 0 ? Math.round((revenue / active.length) * 100) / 100 : 0,
            cancelledOrders: cancelled.length,
            cancelledValue: sum(cancelled, (order) => order.amount),
            overdueOrders: overdue.length,
          },
          byStatus,
          ...(args.groupBy
            ? {
                groupBy: args.groupBy,
                groups: [...groups.values()]
                  .map((row) => ({ ...row, revenue: Math.round(row.revenue * 100) / 100 }))
                  .sort((a, b) => b.revenue - a.revenue)
                  .slice(0, 15),
              }
            : {}),
        },
      };
    }

    if (action.tool === 'get_order_details') {
      const args = this.parseStrictToolArgs(
        getOrderDetailsArgsSchema,
        action.arguments,
        action.tool,
      );
      const result = await this.resolveOrderDetailsResult(args.orderId ?? args.patientName ?? '', context, {
        patientNameOnly: args.patientName !== undefined,
      });
      return {
        actionId: action.id,
        tool: action.tool,
        status: 'executed',
        result,
      };
    }

    if (action.tool === 'search_patients') {
      const args = this.parseStrictToolArgs(
        searchPatientsArgsSchema,
        action.arguments,
        action.tool,
      );
      const pagination = this.resolvePagination({ page: args.page, pageSize: args.pageSize });
      const result = await this.dependencies.patientService.listPatients(
        {
          scope: context.scope,
          ...(args.search ? { search: args.search } : {}),
          sortBy: args.sortBy,
          sortDirection: args.sortDirection,
          statuses: args.status,
        },
        pagination,
      );
      return {
        actionId: action.id,
        tool: action.tool,
        status: 'executed',
        result: {
          items: result.items,
          meta: result.meta,
        },
      };
    }

    if (action.tool === 'get_patient_details') {
      const args = this.parseStrictToolArgs(
        getPatientDetailsArgsSchema,
        action.arguments,
        action.tool,
      );
      const result = await this.dependencies.patientService.getPatientById(
        args.patientId,
        context.scope,
      );
      return {
        actionId: action.id,
        tool: action.tool,
        status: 'executed',
        result,
      };
    }

    if (action.tool === 'list_services') {
      this.parseStrictToolArgs(emptyArgsSchema, action.arguments, action.tool);
      const services = await this.dependencies.catalogRepository.listServices(context.tenantId);
      return { actionId: action.id, tool: action.tool, status: 'executed', result: { services } };
    }

    if (action.tool === 'list_service_prices') {
      this.parseStrictToolArgs(emptyArgsSchema, action.arguments, action.tool);
      const services = await this.dependencies.catalogRepository.listServices(context.tenantId);
      return { actionId: action.id, tool: action.tool, status: 'executed', result: { services } };
    }

    if (action.tool === 'get_company_info') {
      this.parseStrictToolArgs(emptyArgsSchema, action.arguments, action.tool);
      const profile = await this.dependencies.catalogRepository.getCompanyProfile(context.tenantId);
      return { actionId: action.id, tool: action.tool, status: 'executed', result: { profile } };
    }

    if (action.tool === 'get_submission_standards') {
      this.parseStrictToolArgs(emptyArgsSchema, action.arguments, action.tool);
      const profile = await this.dependencies.catalogRepository.getCompanyProfile(context.tenantId);
      return {
        actionId: action.id,
        tool: action.tool,
        status: 'executed',
        result: { standards: profile?.submissionStandards ?? [] },
      };
    }

    if (action.tool === 'search_clinics') {
      const args = this.parseStrictToolArgs(searchClinicsArgsSchema, action.arguments, action.tool);
      const result = await this.dependencies.clinicService.listClinics(
        {
          scope: context.scope,
          ...(args.search ? { search: args.search } : {}),
          sortBy: 'name',
          sortDirection: 'asc',
          statuses: [],
        },
        this.resolvePagination({ page: args.page, pageSize: args.pageSize }),
      );
      return {
        actionId: action.id,
        tool: action.tool,
        status: 'executed',
        result: { items: result.items, meta: result.meta },
      };
    }

    if (action.tool === 'search_doctors') {
      const args = this.parseStrictToolArgs(searchDoctorsArgsSchema, action.arguments, action.tool);
      const result = await this.dependencies.doctorService.listDoctors(
        {
          scope: context.scope,
          ...(args.search ? { search: args.search } : {}),
          ...(args.clinicId ? { clinicId: args.clinicId } : {}),
          sortBy: 'name',
          sortDirection: 'asc',
          statuses: [],
        },
        this.resolvePagination({ page: args.page, pageSize: args.pageSize }),
      );
      return {
        actionId: action.id,
        tool: action.tool,
        status: 'executed',
        result: { items: result.items, meta: result.meta },
      };
    }

    throw new ApplicationError({
      message: 'Read action is not supported by assistant executor',
      statusCode: 400,
      code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
      expose: true,
      details: { tool: action.tool },
    });
  }

  private async executeCreateEntity(input: {
    actionId: string;
    toolName: string;
    payload: Record<string, unknown>;
    context: AssistantExecutionContext;
  }): Promise<AssistantActionExecutionSummary> {
    const args = this.parseStrictToolArgs(createEntityArgsSchema, input.payload, input.toolName);
    const { scope } = input.context;

    if (input.toolName === 'create_patient') {
      const payload = this.parseStrictToolArgs(
        createPatientAssistantPayloadSchema,
        args.payload,
        'create_patient.payload',
      );
      const { clinicId } = await this.resolveClinicForPatientPayload(payload, scope);
      const { doctorId } = await this.resolveDoctorForPatientPayload(payload, clinicId, scope);
      const body = this.parseStrictToolArgs(
        createPatientBodySchema,
        {
          name: payload.name,
          dob: payload.dob,
          gender: payload.gender,
          phone: payload.phone,
          email: payload.email,
          clinicId,
          doctorId,
          status: payload.status,
          lastVisit: payload.lastVisit ?? new Date(),
        },
        'create_patient.payload',
      );
      const result = await this.dependencies.patientService.createPatient(body, scope);
      return {
        actionId: input.actionId,
        tool: input.toolName,
        status: 'executed',
        result: { patient: result },
      };
    }

    if (input.toolName === 'create_doctor') {
      const payload = this.parseStrictToolArgs(
        createDoctorAssistantPayloadSchema,
        args.payload,
        'create_doctor.payload',
      );
      const clinicId = await this.resolveClinicId(payload.clinicId, payload.clinicName, scope);
      const { clinicName: _clinicName, ...doctorPayload } = payload;
      const body = this.parseStrictToolArgs(
        createDoctorBodySchema,
        { ...doctorPayload, clinicId },
        'create_doctor.payload',
      );
      const result = await this.dependencies.doctorService.createDoctor(body, scope);
      return { actionId: input.actionId, tool: input.toolName, status: 'executed', result };
    }

    const body = this.parseStrictToolArgs(
      createClinicBodySchema,
      normalizeSpokenClinicPayload(args.payload),
      'create_clinic.payload',
    );
    const result = await this.dependencies.clinicService.createClinic(body, scope);
    return { actionId: input.actionId, tool: input.toolName, status: 'executed', result };
  }

  private async executeUpdateOrder(input: {
    actionId: string;
    toolName: string;
    payload: Record<string, unknown>;
    context: AssistantExecutionContext;
  }): Promise<AssistantActionExecutionSummary> {
    const normalized = await this.normalizeUpdateOrderArgs(input.payload, input.context);
    const payload = await this.withDerivedUpdateOrderDefaults(normalized.payload, input.context);
    if (Object.keys(payload).length === 0) {
      throw new ApplicationError({
        message: 'Update order payload must contain at least one field',
        statusCode: 400,
        code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
        expose: true,
      });
    }

    const result = await this.dependencies.ordersService.updateOrder(
      normalized.orderId,
      payload,
      input.context.scope,
    );
    await this.replaceAssistantSubOrdersIfNeeded(
      normalized.orderId,
      payload,
      result,
      input.context,
    );
    return {
      actionId: input.actionId,
      tool: input.toolName,
      status: 'executed',
      result,
    };
  }

  private async executeUpdateEntity(input: {
    actionId: string;
    toolName: string;
    payload: Record<string, unknown>;
    context: AssistantExecutionContext;
  }): Promise<AssistantActionExecutionSummary> {
    const { scope } = input.context;

    if (input.toolName === 'update_patient') {
      const args = this.parseStrictToolArgs(updatePatientArgsSchema, input.payload, input.toolName);
      const payload = this.parseStrictToolArgs(
        updatePatientBodySchema,
        args.payload,
        'update_patient.payload',
      );
      if (Object.keys(payload).length === 0) {
        throw new ApplicationError({
          message: 'Update patient payload must contain at least one field',
          statusCode: 400,
          code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
          expose: true,
        });
      }
      const patientId = await this.resolvePatientId(args.patientId, args.patientName, scope);
      const result = await this.dependencies.patientService.updatePatient(
        patientId,
        payload,
        scope,
      );
      return { actionId: input.actionId, tool: input.toolName, status: 'executed', result };
    }

    if (input.toolName === 'update_doctor') {
      const args = this.parseStrictToolArgs(updateDoctorArgsSchema, input.payload, input.toolName);
      const payload = this.parseStrictToolArgs(
        updateDoctorBodySchema,
        args.payload,
        'update_doctor.payload',
      );
      if (Object.keys(payload).length === 0) {
        throw new ApplicationError({
          message: 'Update doctor payload must contain at least one field',
          statusCode: 400,
          code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
          expose: true,
        });
      }
      const doctorId = await this.resolveDoctorId(args.doctorId, args.doctorName, scope);
      const result = await this.dependencies.doctorService.updateDoctor(doctorId, payload, scope);
      return { actionId: input.actionId, tool: input.toolName, status: 'executed', result };
    }

    const args = this.parseStrictToolArgs(updateClinicArgsSchema, input.payload, input.toolName);
    const payload = this.parseStrictToolArgs(
      updateClinicBodySchema,
      args.payload,
      'update_clinic.payload',
    );
    if (Object.keys(payload).length === 0) {
      throw new ApplicationError({
        message: 'Update clinic payload must contain at least one field',
        statusCode: 400,
        code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
        expose: true,
      });
    }
    const clinicId = await this.resolveClinicId(args.clinicId, args.clinicName, scope);
    const result = await this.dependencies.clinicService.updateClinic(clinicId, payload, scope);
    return { actionId: input.actionId, tool: input.toolName, status: 'executed', result };
  }

  private resolvePagination(args: {
    page: number | undefined;
    pageSize: number | undefined;
  }): PaginationQuery {
    const parsed = paginationSchema.parse(args);
    return {
      page: parsed.page,
      pageSize: parsed.pageSize,
    };
  }

  private async resolveOrderIdForDetails(
    orderIdOrNumber: string,
    context: AssistantExecutionContext,
    options?: {
      patientName?: string | undefined;
      doctorName?: string | undefined;
      clinicName?: string | undefined;
      patientNameOnly?: boolean;
    },
  ): Promise<string> {
    if (objectIdRegex.test(orderIdOrNumber)) {
      return orderIdOrNumber;
    }

    const candidateItems = await this.listOrderCandidates(orderIdOrNumber, context);
    if (options?.patientNameOnly) {
      const exactPatientMatches = candidateItems.filter((order) =>
        matchesBilingualEntityName(orderIdOrNumber, order.patientName ?? ''),
      );
      if (exactPatientMatches.length === 1) {
        const [match] = exactPatientMatches;
        if (match) {
          return match.id;
        }
      }
      if (exactPatientMatches.length > 1) {
        throw new ApplicationError({
          message: `Multiple orders match patient '${orderIdOrNumber}'. Please provide orderId.`,
          statusCode: 400,
          code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
          expose: true,
        });
      }
      throw new ApplicationError({
        message: `No order was found for patient '${orderIdOrNumber}'`,
        statusCode: 404,
        code: APPLICATION_ERROR_CODES.NOT_FOUND,
        expose: true,
      });
    }
    const ranked = rankOrderCandidates(
      {
        query: orderIdOrNumber,
        patientName: options?.patientName,
        doctorName: options?.doctorName,
        clinicName: options?.clinicName,
      },
      candidateItems as OrderListItem[],
    );

    if (ranked.items.length === 1) {
      const [match] = ranked.items;
      if (match) {
        return match.id;
      }
    }
    if (ranked.items.length > 1) {
      throw new ApplicationError({
        message: `Multiple orders match '${orderIdOrNumber}'. Please provide orderId.`,
        statusCode: 400,
        code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
        expose: true,
      });
    }

    throw new ApplicationError({
      message: `Order '${orderIdOrNumber}' was not found`,
      statusCode: 404,
      code: APPLICATION_ERROR_CODES.NOT_FOUND,
      expose: true,
    });
  }

  private async resolveOrderDetailsResult(
    orderIdOrNumber: string,
    context: AssistantExecutionContext,
    options?: { patientNameOnly?: boolean },
  ): Promise<unknown> {
    try {
      const resolvedOrderId = await this.resolveOrderIdForDetails(orderIdOrNumber, context, options);
      return await this.dependencies.ordersService.getOrderById(resolvedOrderId, context.scope);
    } catch (error) {
      if (!isOrderAmbiguityError(error)) {
        throw error;
      }

      const matches = await this.findOrderDisambiguationMatches(orderIdOrNumber, context, options);
      if (matches.length === 0) {
        throw error;
      }

      return {
        ambiguous: true,
        input: orderIdOrNumber,
        matches,
      };
    }
  }

  private async findOrderDisambiguationMatches(
    orderIdOrNumber: string,
    context: AssistantExecutionContext,
    options?: { patientNameOnly?: boolean },
  ): Promise<
    Array<{
      id: string;
      orderNumber: string;
      patientName: string;
      doctorName: string;
      clinicName: string;
      status: string;
      dueDate: string;
    }>
  > {
    const candidateItems = await this.listOrderCandidates(orderIdOrNumber, context);
    const ranked = options?.patientNameOnly
      ? {
          items: candidateItems.filter((item) =>
            matchesBilingualEntityName(orderIdOrNumber, item.patientName ?? ''),
          ),
        }
      : rankOrderCandidates({ query: orderIdOrNumber }, candidateItems as OrderListItem[]);
    if (ranked.items.length <= 1) {
      return [];
    }
    return ranked.items.map((item) => ({
      id: item.id,
      orderNumber: item.orderNumber,
      patientName: item.patientName ?? '',
      doctorName: item.doctorName ?? '',
      clinicName: item.clinicName ?? '',
      status: item.status ?? '',
      dueDate: item.dueDate ?? '',
    }));
  }

  private async listOrderCandidates(
    searchText: string,
    context: AssistantExecutionContext,
  ): Promise<
    Array<{
      id: string;
      orderNumber: string;
      patientName: string;
      doctorName: string;
      clinicName: string;
      status: string;
      dueDate: string;
    }>
  > {
    const query = {
      scope: context.scope,
      search: searchText,
      sortBy: 'createdAt' as const,
      sortDirection: 'desc' as const,
      statuses: [],
      serviceIds: [],
    };
    const firstPage = await this.dependencies.ordersService.listOrders(query, {
      page: 1,
      pageSize: 100,
    });
    const candidateItems = [...firstPage.items];
    for (let page = 2; page <= firstPage.meta.totalPages; page += 1) {
      const nextPage = await this.dependencies.ordersService.listOrders(query, {
        page,
        pageSize: 100,
      });
      candidateItems.push(...nextPage.items);
    }
    return candidateItems;
  }

  private async resolveAssistantServiceRows(
    services: AssistantServiceRowInput[] | undefined,
    tenantId: string,
  ): Promise<AssistantServiceRow[]> {
    if (!services || services.length === 0) {
      return [];
    }

    if (typeof this.dependencies.catalogRepository.listServices !== 'function') {
      return services.map((service) => {
        if (service.serviceId === undefined) {
          throw new ApplicationError({
            message: `Service '${service.serviceName ?? ''}' was not found`,
            statusCode: 404,
            code: APPLICATION_ERROR_CODES.NOT_FOUND,
            expose: true,
          });
        }
        return {
          serviceId: service.serviceId,
          serviceDetails: service.serviceDetails,
          serviceForm: service.serviceForm,
          selectedTeeth: service.selectedTeeth,
          scanRequirements: service.scanRequirements,
          fileReferences: service.fileReferences,
        };
      });
    }

    const catalog = await this.dependencies.catalogRepository.listServices(tenantId);
    return services.map((service) => {
      const lookupValue = service.serviceId ?? service.serviceName ?? '';
      if (service.serviceId !== undefined && catalog.length === 0) {
        return {
          serviceId: service.serviceId,
          serviceDetails: service.serviceDetails,
          serviceForm: service.serviceForm,
          selectedTeeth: service.selectedTeeth,
          scanRequirements: service.scanRequirements,
          fileReferences: service.fileReferences,
        };
      }
      const idMatch =
        service.serviceId !== undefined
          ? catalog.filter((catalogService) => catalogService.serviceId === service.serviceId)
          : [];
      const matches =
        idMatch.length > 0
          ? idMatch
          : catalog.filter(
              (catalogService) =>
                matchesBilingualEntityName(lookupValue, catalogService.serviceId) ||
                matchesBilingualEntityName(lookupValue, catalogService.name),
            );

      if (matches.length === 0) {
        throw new ApplicationError({
          message: `Service '${lookupValue}' was not found`,
          statusCode: 404,
          code: APPLICATION_ERROR_CODES.NOT_FOUND,
          expose: true,
        });
      }
      if (matches.length > 1) {
        throw new ApplicationError({
          message: `Multiple services match '${lookupValue}'. Please provide serviceId.`,
          statusCode: 400,
          code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
          expose: true,
        });
      }

      const [match] = matches;
      if (!match) {
        throw new ApplicationError({
          message: `Service '${lookupValue}' was not found`,
          statusCode: 404,
          code: APPLICATION_ERROR_CODES.NOT_FOUND,
          expose: true,
        });
      }
      return {
        serviceId: match.serviceId,
        serviceDetails: service.serviceDetails,
        serviceForm: service.serviceForm,
        selectedTeeth: service.selectedTeeth,
        scanRequirements: service.scanRequirements,
        fileReferences: service.fileReferences,
      };
    });
  }

  private async resolveAssistantServiceIds(
    serviceReferences: string[],
    tenantId: string,
  ): Promise<string[]> {
    if (serviceReferences.length === 0) {
      return [];
    }

    if (typeof this.dependencies.catalogRepository.listServices !== 'function') {
      return serviceReferences;
    }

    const catalog = await this.dependencies.catalogRepository.listServices(tenantId);
    if (catalog.length === 0) {
      return serviceReferences;
    }

    return serviceReferences.map((reference) => {
      const matches = catalog.filter(
        (service) =>
          matchesBilingualEntityName(reference, service.serviceId) ||
          matchesBilingualEntityName(reference, service.name),
      );
      if (matches.length > 1) {
        throw new ApplicationError({
          message: `Multiple services match '${reference}'. Please provide serviceId.`,
          statusCode: 400,
          code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
          expose: true,
        });
      }
      return matches[0]?.serviceId ?? reference;
    });
  }

  private async deriveAssistantOrderDefaults(
    services:
      | Array<{
          serviceId: string;
          selectedTeeth: number[];
        }>
      | undefined,
    tenantId: string,
  ): Promise<{
    restoration?: RestorativeType;
    arch?: ArchType;
    units?: number;
    amount?: number;
  }> {
    const normalizedServices = services ?? [];
    const allTeeth = Array.from(
      new Set(normalizedServices.flatMap((service) => service.selectedTeeth)),
    );
    const units = allTeeth.length > 0 ? allTeeth.length : undefined;
    const arch = allTeeth.length > 0 ? this.deriveArchFromSelectedTeeth(allTeeth) : undefined;

    if (normalizedServices.length === 0) {
      return {
        ...(arch ? { arch } : {}),
        ...(units !== undefined ? { units } : {}),
      };
    }

    const [firstService] = normalizedServices;
    const catalog = await this.dependencies.catalogRepository.listServices(tenantId);
    const priceById = new Map(catalog.map((service) => [service.serviceId, service.basePrice]));
    const amount = normalizedServices.reduce(
      (sum, service) => sum + (priceById.get(service.serviceId) ?? 0),
      0,
    );

    return {
      ...(firstService?.serviceId
        ? { restoration: this.mapServiceIdToRestoration(firstService.serviceId) }
        : {}),
      ...(arch ? { arch } : {}),
      ...(units !== undefined ? { units } : {}),
      amount,
    };
  }

  private async withDerivedUpdateOrderDefaults(
    payload: OrderUpdatePayload,
    context: AssistantExecutionContext,
  ): Promise<OrderUpdatePayload> {
    const services = payload.creationData?.services;
    if (!services || services.length === 0) {
      return payload;
    }

    const defaults = await this.deriveAssistantOrderDefaults(
      services.map((service) => ({
        serviceId: service.serviceId,
        selectedTeeth: service.selectedTeeth,
      })),
      context.tenantId,
    );
    const allTeeth = Array.from(new Set(services.flatMap((service) => service.selectedTeeth)));

    return {
      ...payload,
      restoration: payload.restoration ?? defaults.restoration,
      units: payload.units ?? defaults.units,
      amount: payload.amount ?? defaults.amount,
      arch: payload.arch ?? this.deriveArchFromSelectedTeeth(allTeeth),
    };
  }

  private async replaceAssistantSubOrdersIfNeeded(
    orderId: string,
    payload: OrderUpdatePayload,
    updatedOrder: {
      priority: 'Low' | 'Normal' | 'High' | 'Urgent';
      dueDate: string;
      notes: string;
    },
    context: AssistantExecutionContext,
  ): Promise<void> {
    const serviceRows = payload.creationData?.services;
    if (serviceRows === undefined) {
      return;
    }

    const dueDate =
      payload.dueDate instanceof Date ? payload.dueDate : new Date(updatedOrder.dueDate);
    const priority = payload.priority ?? updatedOrder.priority;
    const notes = payload.notes ?? updatedOrder.notes;
    const subOrders = await this.buildAssistantSubOrderPayloads(
      serviceRows,
      context.tenantId,
      priority,
      dueDate,
      notes,
    );
    await this.dependencies.ordersService.replaceSubOrders(orderId, subOrders, context.scope);
  }

  private async buildAssistantSubOrderPayloads(
    serviceRows: Array<{
      serviceId: string;
      serviceDetails: Record<string, string>;
      serviceForm: Record<string, string>;
      selectedTeeth: number[];
      scanRequirements: string[];
      fileReferences: string[];
    }>,
    tenantId: string,
    priority: 'Low' | 'Normal' | 'High' | 'Urgent',
    dueDate: Date,
    notes: string,
  ): Promise<SubOrderWritePayload[]> {
    const catalog = await this.dependencies.catalogRepository.listServices(tenantId);
    const catalogById = new Map(catalog.map((service) => [service.serviceId, service]));

    return serviceRows.map((service) => {
      const catalogService = catalogById.get(service.serviceId);
      const scanRequirements =
        service.scanRequirements.length > 0
          ? [...service.scanRequirements]
          : [...(catalogService?.scanRequirements ?? [])];
      const selectedTeeth = Array.from(new Set(service.selectedTeeth));

      return {
        service: catalogService?.name ?? service.serviceId,
        icon: '',
        status: 'pending',
        formsComplete: 0,
        formsTotal: 0,
        scansComplete: 0,
        scansTotal: scanRequirements.length,
        teeth: selectedTeeth,
        priority,
        dueDate,
        notes,
        creationData: {
          ...service,
          scanRequirements,
          selectedTeeth,
        },
      };
    });
  }

  private mapServiceIdToRestoration(serviceId: string | undefined): RestorativeType {
    if (serviceId === 'surgical-guide') return 'Implant Crown';
    if (serviceId === 'final-restoration' || serviceId === 'fmb') return 'Bridge';
    if (serviceId === 'gfmr' || serviceId === 'full-guide') return 'Full Arch';
    if (serviceId === 'temp-restoration') return 'Crown';
    return 'Crown';
  }

  private deriveArchFromSelectedTeeth(teeth: readonly number[]): ArchType {
    const hasUpper = teeth.some((tooth) => tooth >= 11 && tooth <= 28);
    const hasLower = teeth.some((tooth) => tooth >= 31 && tooth <= 48);
    if (hasUpper && hasLower) return 'Both';
    if (hasUpper) return 'Maxilla';
    if (hasLower) return 'Mandible';
    return 'Both';
  }

  private async resolvePatientId(
    patientId: string | undefined,
    patientName: string | undefined,
    scope: DataVisibilityScope,
  ): Promise<string> {
    if (patientId !== undefined) {
      if (objectIdRegex.test(patientId)) {
        return patientId;
      }
      throw new ApplicationError({
        message: `Invalid patientId '${patientId}'`,
        statusCode: 400,
        code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
        expose: true,
      });
    }
    if (!patientName) {
      throw new ApplicationError({
        message: 'patientId or patientName is required',
        statusCode: 400,
        code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
        expose: true,
      });
    }

    const result = await this.dependencies.patientService.listPatients(
      {
        scope,
        search: patientName,
        sortBy: 'createdAt',
        sortDirection: 'desc',
        statuses: [],
      },
      { page: 1, pageSize: 100 },
    );
    const exact = result.items.filter((item) => matchesBilingualEntityName(patientName, item.name));
    if (exact.length === 1) {
      const [match] = exact;
      if (match) {
        return match.id;
      }
    }
    if (exact.length > 1) {
      throw new ApplicationError({
        message: `Multiple patients match '${patientName}'. Please provide patientId.`,
        statusCode: 400,
        code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
        expose: true,
      });
    }
    throw new ApplicationError({
      message: `Patient '${patientName}' was not found`,
      statusCode: 404,
      code: APPLICATION_ERROR_CODES.NOT_FOUND,
      expose: true,
    });
  }

  private async resolveDoctorId(
    doctorId: string | undefined,
    doctorName: string | undefined,
    scope: DataVisibilityScope,
  ): Promise<string> {
    if (doctorId !== undefined) {
      if (objectIdRegex.test(doctorId)) {
        return doctorId;
      }
      throw new ApplicationError({
        message: `Invalid doctorId '${doctorId}'`,
        statusCode: 400,
        code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
        expose: true,
      });
    }
    if (doctorName) {
      const result = await this.dependencies.doctorService.listDoctors(
        {
          scope,
          search: doctorName,
          sortBy: 'createdAt',
          sortDirection: 'desc',
          statuses: [],
        },
        { page: 1, pageSize: 100 },
      );
      const exact = result.items.filter((item) =>
        matchesBilingualEntityName(doctorName, item.name),
      );
      if (exact.length === 1) {
        const [match] = exact;
        if (match) {
          return match.id;
        }
      }
      if (exact.length > 1) {
        throw new ApplicationError({
          message: `Multiple doctors match '${doctorName}'. Please provide doctorId.`,
          statusCode: 400,
          code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
          expose: true,
        });
      }
      throw new ApplicationError({
        message: `Doctor '${doctorName}' was not found`,
        statusCode: 404,
        code: APPLICATION_ERROR_CODES.NOT_FOUND,
        expose: true,
      });
    }
    throw new ApplicationError({
      message: 'doctorId or doctorName is required',
      statusCode: 400,
      code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
      expose: true,
    });
  }

  private async resolveClinicId(
    clinicId: string | undefined,
    clinicName: string | undefined,
    scope: DataVisibilityScope,
  ): Promise<string> {
    if (clinicId !== undefined) {
      if (objectIdRegex.test(clinicId)) {
        return clinicId;
      }
      throw new ApplicationError({
        message: `Invalid clinicId '${clinicId}'`,
        statusCode: 400,
        code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
        expose: true,
      });
    }
    if (clinicName) {
      const result = await this.dependencies.clinicService.listClinics(
        {
          scope,
          search: clinicName,
          sortBy: 'createdAt',
          sortDirection: 'desc',
          statuses: [],
        },
        { page: 1, pageSize: 100 },
      );
      const exact = result.items.filter((item) =>
        matchesBilingualEntityName(clinicName, item.name),
      );
      if (exact.length === 1) {
        const [match] = exact;
        if (match) {
          return match.id;
        }
      }
      if (exact.length > 1) {
        throw new ApplicationError({
          message: `Multiple clinics match '${clinicName}'. Please provide clinicId.`,
          statusCode: 400,
          code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
          expose: true,
        });
      }
      throw new ApplicationError({
        message: `Clinic '${clinicName}' was not found`,
        statusCode: 404,
        code: APPLICATION_ERROR_CODES.NOT_FOUND,
        expose: true,
      });
    }
    throw new ApplicationError({
      message: 'clinicId or clinicName is required',
      statusCode: 400,
      code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
      expose: true,
    });
  }

  private parseUpdateOrderPayload(payload: Record<string, unknown>) {
    const schema = z
      .object({
        orderNumber: z.string().trim().min(1).optional(),
        patientId: z.string().trim().min(1).optional(),
        patientName: z.string().trim().min(1).optional(),
        doctorId: z.string().trim().min(1).optional(),
        doctorName: z.string().trim().min(1).optional(),
        clinicId: z.string().trim().min(1).optional(),
        clinicName: z.string().trim().min(1).optional(),
        scanCenterId: z.string().trim().min(1).optional(),
        status: z.enum(ORDER_STATUS_VALUES).optional(),
        priority: z.enum(['Low', 'Normal', 'High', 'Urgent']).optional(),
        restoration: z
          .enum([
            'Crown',
            'Bridge',
            'Veneer',
            'Implant Crown',
            'Full Arch',
            'Night Guard',
            'Inlay',
            'Onlay',
            'Partial Denture',
            'Complete Denture',
          ])
          .optional(),
        arch: z.enum(['Maxilla', 'Mandible', 'Both']).optional(),
        format: z.string().trim().min(1).optional(),
        shade: z.string().trim().min(1).optional(),
        units: z.coerce.number().int().min(1).optional(),
        amount: z.coerce.number().min(0).optional(),
        billed: z.boolean().optional(),
        billedAmount: z.coerce.number().min(0).optional(),
        billTo: z.string().trim().min(1).optional(),
        vouchers: z.coerce.number().int().min(0).optional(),
        isLocked: z.boolean().optional(),
        hasNotes: z.boolean().optional(),
        notes: z.string().optional(),
        servicesMode: z.enum(['add', 'replace']).optional(),
        creationData: z
          .object({
            services: z.array(
              z
                .object({
                  serviceId: z.string().trim().min(1).optional(),
                  serviceName: z.string().trim().min(1).optional(),
                  serviceDetails: z.record(z.string(), z.string()).default({}),
                  serviceForm: z.record(z.string(), z.string()).default({}),
                  selectedTeeth: z.array(z.coerce.number().int().min(1).max(99)).default([]),
                  scanRequirements: z.array(z.string()).default([]),
                  fileReferences: z.array(z.string()).default([]),
                })
                .refine(
                  (service) => service.serviceId !== undefined || service.serviceName !== undefined,
                  { message: 'serviceId or serviceName is required' },
                ),
            ),
            communication: z
              .object({
                internalCaseNote: z.string().default(''),
                internalCaseFiles: z.array(z.string()).default([]),
                sendMailTo: z.array(z.string()).default([]),
                sendIhTaskTo: z.string().optional(),
                rushTask: z.boolean().default(false),
              })
              .optional(),
          })
          .optional(),
        archiveDate: z.coerce.date().nullable().optional(),
        receivedAt: z.coerce.date().optional(),
        sentAt: z.coerce.date().optional(),
        chargedAt: z.coerce.date().optional(),
        dueDate: z.coerce.date().optional(),
        changeRequestId: z.string().trim().min(1).optional(),
        csTask: z.string().trim().min(1).optional(),
        technicianId: z.string().trim().min(1).optional(),
      })
      .strict();

    const parsed = this.parseStrictToolArgs(schema, payload, 'update_order.payload');
    return stripUndefined(parsed);
  }

  private parseStrictToolArgs<TSchema extends z.ZodTypeAny>(
    schema: TSchema,
    value: unknown,
    toolName: string,
  ): z.infer<TSchema> {
    const parsed = schema.safeParse(value);
    if (parsed.success) {
      return parsed.data;
    }

    throw new ApplicationError({
      message: 'Assistant tool arguments are invalid',
      statusCode: 400,
      code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
      expose: true,
      details: {
        tool: toolName,
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
    });
  }

  private async resolveClinicForPatientPayload(
    payload: z.infer<typeof createPatientAssistantPayloadSchema>,
    scope: DataVisibilityScope,
  ): Promise<{ clinicId: string }> {
    if (payload.clinicId !== undefined) {
      if (!objectIdRegex.test(payload.clinicId)) {
        throw new ApplicationError({
          message: `Invalid clinicId '${payload.clinicId}'`,
          statusCode: 400,
          code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
          expose: true,
        });
      }
      return { clinicId: payload.clinicId };
    }

    if (!payload.clinicName) {
      throw new ApplicationError({
        message: 'create_patient requires clinicId or clinicName',
        statusCode: 400,
        code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
        expose: true,
      });
    }

    const clinics = await this.dependencies.clinicService.listClinics(
      {
        scope,
        search: payload.clinicName,
        sortBy: 'name',
        sortDirection: 'asc',
        statuses: [],
      },
      { page: 1, pageSize: 100 },
    );
    const exactMatches = clinics.items.filter((clinic) =>
      matchesBilingualEntityName(payload.clinicName ?? '', clinic.name),
    );
    if (exactMatches.length === 1) {
      const [exact] = exactMatches;
      if (exact) {
        return { clinicId: exact.id };
      }
    }
    if (exactMatches.length > 1) {
      throw new ApplicationError({
        message: `Multiple clinics match '${payload.clinicName}'. Please provide clinicId.`,
        statusCode: 400,
        code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
        expose: true,
      });
    }

    throw new ApplicationError({
      message: `Clinic name "${payload.clinicName}" was not found. Create the clinic first or provide a valid clinicId.`,
      statusCode: 400,
      code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
      expose: true,
      details: {
        clinicName: payload.clinicName,
      },
    });
  }

  private async resolveDoctorForPatientPayload(
    payload: z.infer<typeof createPatientAssistantPayloadSchema>,
    clinicId: string,
    scope: DataVisibilityScope,
  ): Promise<{ doctorId: string }> {
    if (payload.doctorId !== undefined) {
      if (!objectIdRegex.test(payload.doctorId)) {
        throw new ApplicationError({
          message: `Invalid doctorId '${payload.doctorId}'`,
          statusCode: 400,
          code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
          expose: true,
        });
      }
      return { doctorId: payload.doctorId };
    }

    if (!payload.doctorName) {
      throw new ApplicationError({
        message: 'create_patient requires doctorId or doctorName',
        statusCode: 400,
        code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
        expose: true,
      });
    }

    const doctors = await this.dependencies.doctorService.listDoctors(
      {
        scope,
        search: payload.doctorName,
        clinicId,
        sortBy: 'name',
        sortDirection: 'asc',
        statuses: [],
      },
      { page: 1, pageSize: 100 },
    );
    const exactMatches = doctors.items.filter((doctor) =>
      matchesBilingualEntityName(payload.doctorName ?? '', doctor.name),
    );
    if (exactMatches.length === 1) {
      const [exact] = exactMatches;
      if (exact) {
        return { doctorId: exact.id };
      }
    }
    if (exactMatches.length > 1) {
      throw new ApplicationError({
        message: `Multiple doctors match '${payload.doctorName}'. Please provide doctorId.`,
        statusCode: 400,
        code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
        expose: true,
      });
    }

    throw new ApplicationError({
      message: `Doctor name "${payload.doctorName}" was not found in the selected clinic. Create the doctor first or provide a valid doctorId.`,
      statusCode: 400,
      code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
      expose: true,
      details: {
        doctorName: payload.doctorName,
        clinicId,
      },
    });
  }

  private async listOrdersAcrossAllPages(
    query: Parameters<OrdersService['listOrders']>[0],
    pagination: PaginationQuery,
  ): Promise<Awaited<ReturnType<OrdersService['listOrders']>>> {
    const firstPage = await this.dependencies.ordersService.listOrders(query, pagination);
    const items = [...firstPage.items];
    const totalPages = Math.max(firstPage.meta.totalPages, 1);

    for (let page = pagination.page + 1; page <= totalPages; page += 1) {
      const pageResult = await this.dependencies.ordersService.listOrders(query, {
        page,
        pageSize: pagination.pageSize,
      });
      items.push(...pageResult.items);
    }

    return {
      items,
      meta: {
        ...firstPage.meta,
        page: pagination.page,
        pageSize: pagination.pageSize,
      },
    };
  }

  private async normalizeUpdateOrderArgs(
    payload: Record<string, unknown>,
    context: AssistantExecutionContext,
  ): Promise<{ orderId: string; payload: OrderUpdatePayload }> {
    const args = this.parseStrictToolArgs(updateOrderArgsSchema, payload, 'update_order');
    const orderSelector = args.orderId ?? args.patientName;
    if (!orderSelector) {
      throw new ApplicationError({
        message: 'update_order requires orderId or patientName',
        statusCode: 400,
        code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
        expose: true,
      });
    }
    const resolvedOrderId = await this.resolveOrderIdForDetails(orderSelector, context, {
      patientName: args.patientName,
      doctorName: args.doctorName,
      clinicName: args.clinicName,
    });
    const parsedPayload = this.parseUpdateOrderPayload(args.payload);
    const {
      patientName: _patientName,
      doctorName: _doctorName,
      clinicName: _clinicName,
      creationData: parsedCreationData,
      servicesMode,
      ...orderFields
    } = parsedPayload;
    const normalizedPayload: OrderUpdatePayload = { ...orderFields };

    if (parsedPayload.patientId !== undefined || parsedPayload.patientName !== undefined) {
      const patientId = await this.resolvePatientId(
        parsedPayload.patientId,
        parsedPayload.patientName,
        context.scope,
      );
      normalizedPayload.patientId = patientId;
    }
    if (parsedPayload.doctorId !== undefined || parsedPayload.doctorName !== undefined) {
      normalizedPayload.doctorId = await this.resolveDoctorId(
        parsedPayload.doctorId,
        parsedPayload.doctorName,
        context.scope,
      );
    }
    if (parsedPayload.clinicId !== undefined || parsedPayload.clinicName !== undefined) {
      normalizedPayload.clinicId = await this.resolveClinicId(
        parsedPayload.clinicId,
        parsedPayload.clinicName,
        context.scope,
      );
    }
    if (parsedCreationData) {
      const incomingServices = await this.resolveAssistantServiceRows(
        parsedCreationData.services,
        context.tenantId,
      );
      const effectiveServicesMode: UpdateOrderServicesMode = servicesMode ?? 'add';
      const mergedServices =
        effectiveServicesMode === 'replace'
          ? incomingServices
          : await this.mergeWithExistingOrderServices(
              resolvedOrderId,
              incomingServices,
              context.scope,
            );
      normalizedPayload.creationData = {
        ...parsedCreationData,
        services: mergedServices,
      };
    }

    return {
      orderId: resolvedOrderId,
      payload: normalizedPayload,
    };
  }

  private async mergeWithExistingOrderServices(
    orderId: string,
    incomingServices: AssistantServiceRow[],
    scope: DataVisibilityScope,
  ): Promise<AssistantServiceRow[]> {
    if (incomingServices.length === 0) {
      return [];
    }
    const order = await this.dependencies.ordersService.getOrderById(orderId, scope);
    const existingServices = order.creationData?.services ?? [];
    if (existingServices.length === 0) {
      return incomingServices;
    }

    const merged = existingServices.map((service) => ({
      serviceId: service.serviceId,
      serviceDetails: { ...service.serviceDetails },
      serviceForm: { ...service.serviceForm },
      selectedTeeth: Array.from(new Set(service.selectedTeeth)).sort((a, b) => a - b),
      scanRequirements: [...(service.scanRequirements ?? [])],
      fileReferences: [...(service.fileReferences ?? [])],
    }));

    for (const incoming of incomingServices) {
      const existingIndex = merged.findIndex((service) => service.serviceId === incoming.serviceId);
      if (existingIndex === -1) {
        merged.push({
          ...incoming,
          selectedTeeth: Array.from(new Set(incoming.selectedTeeth)).sort((a, b) => a - b),
        });
        continue;
      }

      const current = merged[existingIndex];
      if (!current) {
        continue;
      }
      merged[existingIndex] = {
        ...current,
        ...incoming,
        selectedTeeth: Array.from(
          new Set([...current.selectedTeeth, ...incoming.selectedTeeth]),
        ).sort((a, b) => a - b),
        serviceDetails: incoming.serviceDetails,
        serviceForm: incoming.serviceForm,
      };
    }

    return merged;
  }
}

function containsDeleteOperation(toolName: string): boolean {
  return /delete|remove|truncate|drop/i.test(toolName);
}

function isOrderAmbiguityError(error: unknown): boolean {
  return (
    error instanceof ApplicationError &&
    error.statusCode === 400 &&
    /multiple orders match/i.test(error.message)
  );
}

function stripUndefined<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).filter(([, propertyValue]) => propertyValue !== undefined),
  ) as T;
}

function normalizeSpokenClinicPayload(payload: Record<string, unknown>): Record<string, unknown> {
  const normalized = { ...payload };
  if (typeof normalized.phone === 'string') {
    normalized.phone = normalizeSpokenDigits(normalized.phone);
  }
  if (typeof normalized.email === 'string') {
    normalized.email = normalized.email
      .replace(/\s*@\s*/g, '@')
      .replace(/\s*\.\s*/g, '.')
      .trim();
  }
  return normalized;
}

function normalizeSpokenDigits(value: string): string {
  return value
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/\s+/g, '');
}
