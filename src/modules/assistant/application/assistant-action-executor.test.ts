import { Types } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';

import { AssistantActionExecutor } from './assistant-action-executor';

const context = {
  scope: {
    tenantId: new Types.ObjectId('66f100000000000000000001'),
    userId: new Types.ObjectId('66f1000000000000000000aa'),
    roles: ['staff'] as string[],
    isAdmin: false,
    isDoctor: false,
    isTechnician: false,
    isStaff: true,
    isManager: false,
  },
  tenantId: '66f100000000000000000001',
} as const;

describe('AssistantActionExecutor', () => {
  it('resolves an Arabic clinic name when creating a doctor', async () => {
    const createDoctor = vi.fn().mockResolvedValue({ id: 'doctor-1' });
    const listClinics = vi.fn().mockResolvedValue({
      items: [{ id: '66f100000000000000000222', name: 'Dental Care Clinic 2' }],
      meta: { totalItems: 1, page: 1, pageSize: 100, totalPages: 1 },
    });
    const executor = new AssistantActionExecutor({
      ordersService: {} as never,
      patientService: {} as never,
      doctorService: { createDoctor } as never,
      clinicService: { listClinics } as never,
      catalogRepository: {} as never,
    });

    await executor.executeConfirmedWriteAction({
      actionId: 'a-create-doctor-arabic',
      toolName: 'create_doctor',
      payload: {
        payload: {
          name: 'Youssef',
          specialty: 'General Dentistry',
          clinicName: 'دينتال كير كلينيك ٢',
          email: 'youssef@example.com',
          phone: '01000000000',
          joinedDate: '2026-11-28',
        },
      },
      context,
    });

    expect(createDoctor).toHaveBeenCalledWith(
      expect.objectContaining({ clinicId: '66f100000000000000000222', name: 'Youssef' }),
      context.scope,
    );
  });

  it('normalizes spoken separators in clinic contact fields without changing their values', async () => {
    const createClinic = vi.fn().mockResolvedValue({ id: 'clinic-15' });
    const executor = new AssistantActionExecutor({
      ordersService: {} as never,
      patientService: {} as never,
      doctorService: {} as never,
      clinicService: { createClinic } as never,
      catalogRepository: {} as never,
    });

    await executor.executeConfirmedWriteAction({
      actionId: 'a-create-clinic-spoken-fields',
      toolName: 'create_clinic',
      payload: {
        payload: {
          name: 'Dental Care 15',
          address: 'Fifth Settlement',
          city: 'Cairo',
          phone: '0 2 2 5 5 5 0 0 0 0',
          email: 'care15@ example.com',
          accountManager: 'Mohamed',
        },
      },
      context,
    });

    expect(createClinic).toHaveBeenCalledWith(
      expect.objectContaining({
        phone: '0225550000',
        email: 'care15@example.com',
      }),
      context.scope,
    );
  });

  it('resolves an Arabic patient name for update_patient and rejects ambiguity', async () => {
    const updatePatient = vi.fn().mockResolvedValue({ id: 'patient-1' });
    const listPatients = vi.fn().mockResolvedValue({
      items: [{ id: 'patient-1', name: 'Saif' }],
      meta: { totalItems: 1, page: 1, pageSize: 100, totalPages: 1 },
    });
    const executor = new AssistantActionExecutor({
      ordersService: {} as never,
      patientService: { listPatients, updatePatient } as never,
      doctorService: {} as never,
      clinicService: {} as never,
      catalogRepository: {} as never,
    });

    await executor.executeConfirmedWriteAction({
      actionId: 'a-update-patient-arabic',
      toolName: 'update_patient',
      payload: { patientName: 'سيف', payload: { phone: '0100' } },
      context,
    });

    expect(updatePatient).toHaveBeenCalledWith('patient-1', { phone: '0100' }, context.scope);

    listPatients.mockResolvedValueOnce({
      items: [
        { id: 'patient-1', name: 'Saif' },
        { id: 'patient-2', name: 'Saif' },
      ],
      meta: { totalItems: 2, page: 1, pageSize: 100, totalPages: 1 },
    });
    await expect(
      executor.executeConfirmedWriteAction({
        actionId: 'a-update-patient-ambiguous',
        toolName: 'update_patient',
        payload: { patientName: 'سيف', payload: { phone: '0101' } },
        context,
      }),
    ).rejects.toThrow(/multiple patients match/i);
  });

  it('resolves order-number input for get_order_details before fetching details', async () => {
    const listOrders = vi.fn().mockResolvedValue({
      items: [{ id: '66f100000000000000000123', orderNumber: 'DL-026015' }],
      meta: { totalItems: 1, page: 1, pageSize: 20, totalPages: 1 },
    });
    const getOrderById = vi.fn().mockImplementation(async (orderId: string) => {
      if (orderId !== '66f100000000000000000123') {
        throw new Error(`invalid object id: ${orderId}`);
      }

      return { id: orderId, orderNumber: 'DL-026015', subOrders: [] };
    });

    const executor = new AssistantActionExecutor({
      ordersService: { listOrders, getOrderById } as never,
      patientService: {} as never,
      doctorService: {} as never,
      clinicService: {} as never,
      catalogRepository: { listServices: vi.fn().mockResolvedValue([]) } as never,
    });

    const actions = await executor.executeReadActions(
      [
        {
          id: 'a1',
          tool: 'get_order_details',
          arguments: { orderId: 'DL-026015' },
          dependsOn: [],
        },
      ],
      new Map([
        [
          'a1',
          {
            name: 'get_order_details',
            description: 'Get order details by order id',
            argumentsHint: '{"orderId": string}',
            operationType: 'read',
            requiredCapabilities: [],
            capabilityMatchMode: 'all',
            requiresConfirmation: false,
            timeoutMs: 20000,
            auditMetadata: { domain: 'orders', action: 'details' },
          },
        ],
      ]),
      context,
    );

    expect(listOrders).toHaveBeenCalledTimes(1);
    expect(getOrderById).toHaveBeenCalledWith('66f100000000000000000123', context.scope);
    expect(actions[0]?.tool).toBe('get_order_details');
  });

  it('resolves transliterated patient names for get_order_details', async () => {
    const listOrders = vi
      .fn()
      .mockResolvedValueOnce({
        items: [],
        meta: { totalItems: 2, page: 1, pageSize: 100, totalPages: 2 },
      })
      .mockResolvedValueOnce({
        items: [
          {
            id: '66f100000000000000000125',
            orderNumber: 'DL-026016',
            patientName: 'Saif',
          },
          {
            id: '66f100000000000000000126',
            orderNumber: 'DL-026017',
            patientName: 'Amina Saif',
          },
        ],
        meta: { totalItems: 3, page: 2, pageSize: 100, totalPages: 2 },
      });
    const getOrderById = vi.fn().mockResolvedValue({
      id: '66f100000000000000000125',
      orderNumber: 'DL-026016',
      patientName: 'Saif',
      subOrders: [],
    });
    const executor = new AssistantActionExecutor({
      ordersService: { listOrders, getOrderById } as never,
      patientService: {} as never,
      doctorService: {} as never,
      clinicService: {} as never,
      catalogRepository: { listServices: vi.fn().mockResolvedValue([]) } as never,
    });

    await executor.executeReadActions(
      [
        {
          id: 'a1',
          tool: 'get_order_details',
          arguments: { patientName: 'sief' },
          dependsOn: [],
        },
      ],
      new Map([
        [
          'a1',
          {
            name: 'get_order_details',
            description: 'Get order details by order id',
            argumentsHint: '{"orderId": string}',
            operationType: 'read',
            requiredCapabilities: [],
            capabilityMatchMode: 'all',
            requiresConfirmation: false,
            timeoutMs: 20000,
            auditMetadata: { domain: 'orders', action: 'details' },
          },
        ],
      ]),
      context,
    );

    expect(getOrderById).toHaveBeenCalledWith('66f100000000000000000125', context.scope);
    expect(listOrders).toHaveBeenCalledTimes(2);
  });

  it('returns disambiguation options for patient-name order details when multiple orders match', async () => {
    const listOrders = vi.fn().mockResolvedValue({
      items: [
        { id: '66f100000000000000000126', orderNumber: 'DL-026017', patientName: 'Saif' },
        { id: '66f100000000000000000127', orderNumber: 'DL-026018', patientName: 'Saif' },
      ],
      meta: { totalItems: 2, page: 1, pageSize: 100, totalPages: 1 },
    });
    const getOrderById = vi.fn();
    const executor = new AssistantActionExecutor({
      ordersService: { listOrders, getOrderById } as never,
      patientService: {} as never,
      doctorService: {} as never,
      clinicService: {} as never,
      catalogRepository: { listServices: vi.fn().mockResolvedValue([]) } as never,
    });

    const actions = await executor.executeReadActions(
      [
        {
          id: 'a1',
          tool: 'get_order_details',
          arguments: { orderId: 'sief' },
          dependsOn: [],
        },
      ],
      new Map([
        [
          'a1',
          {
            name: 'get_order_details',
            description: 'Get order details by order id',
            argumentsHint: '{"orderId": string}',
            operationType: 'read',
            requiredCapabilities: [],
            capabilityMatchMode: 'all',
            requiresConfirmation: false,
            timeoutMs: 20000,
            auditMetadata: { domain: 'orders', action: 'details' },
          },
        ],
      ]),
      context,
    );

    expect(actions[0]).toEqual(
      expect.objectContaining({
        status: 'executed',
        result: expect.objectContaining({
          ambiguous: true,
          matches: expect.arrayContaining([
            expect.objectContaining({
              id: '66f100000000000000000126',
              orderNumber: 'DL-026017',
            }),
            expect.objectContaining({
              id: '66f100000000000000000127',
              orderNumber: 'DL-026018',
            }),
          ]),
        }),
      }),
    );
    expect(getOrderById).not.toHaveBeenCalled();
  });

  it('does not resolve a partial order number to a different order', async () => {
    const listOrders = vi.fn().mockResolvedValue({
      items: [
        { id: '66f100000000000000000123', orderNumber: 'DL-010' },
        { id: '66f100000000000000000124', orderNumber: 'DL-0100' },
      ],
      meta: { totalItems: 2, page: 1, pageSize: 20, totalPages: 1 },
    });
    const getOrderById = vi.fn();
    const executor = new AssistantActionExecutor({
      ordersService: { listOrders, getOrderById } as never,
      patientService: {} as never,
      doctorService: {} as never,
      clinicService: {} as never,
      catalogRepository: { listServices: vi.fn().mockResolvedValue([]) } as never,
    });

    const actions = await executor.executeReadActions(
      [
        {
          id: 'a1',
          tool: 'get_order_details',
          arguments: { orderId: 'DL-01' },
          dependsOn: [],
        },
      ],
      new Map([
        [
          'a1',
          {
            name: 'get_order_details',
            description: 'Get order details by order id',
            argumentsHint: '{"orderId": string}',
            operationType: 'read',
            requiredCapabilities: [],
            capabilityMatchMode: 'all',
            requiresConfirmation: false,
            timeoutMs: 20000,
            auditMetadata: { domain: 'orders', action: 'details' },
          },
        ],
      ]),
      context,
    );
    expect(actions[0]).toEqual(
      expect.objectContaining({
        status: 'failed',
        error: expect.stringMatching(/order .*not found/i),
      }),
    );
    expect(getOrderById).not.toHaveBeenCalled();
  });

  it('auto-creates missing clinic and doctor when creating patient with names', async () => {
    const listClinics = vi.fn().mockResolvedValue({
      items: [],
      meta: { totalItems: 0, page: 1, pageSize: 20, totalPages: 0 },
    });
    const listDoctors = vi.fn().mockResolvedValue({
      items: [],
      meta: { totalItems: 0, page: 1, pageSize: 20, totalPages: 0 },
    });
    const createPatient = vi.fn().mockResolvedValue({
      id: 'patient-1',
      name: 'yousseff',
      clinicId: 'clinic-1',
      doctorId: 'doctor-1',
    });

    const executor = new AssistantActionExecutor({
      ordersService: {} as never,
      patientService: { createPatient } as never,
      doctorService: { listDoctors } as never,
      clinicService: { listClinics } as never,
      catalogRepository: {} as never,
    });

    await expect(
      executor.executeConfirmedWriteAction({
        actionId: 'a-create-patient',
        toolName: 'create_patient',
        payload: {
          payload: {
            name: 'yousseff',
            dob: '2005-08-15',
            gender: 'M',
            phone: '01151711722',
            email: 'ym0998682@gmail.com',
            clinicName: 'Dental Care Clinic 2',
            doctorName: 'Omar Khalil',
          },
        },
        context,
      }),
    ).rejects.toThrow(/clinic name.*not found/i);
    expect(createPatient).not.toHaveBeenCalled();
  });

  it('rejects an invalid explicit patientId instead of resolving a provided name', async () => {
    const listPatients = vi.fn();
    const updatePatient = vi.fn();
    const executor = new AssistantActionExecutor({
      ordersService: {} as never,
      patientService: { listPatients, updatePatient } as never,
      doctorService: {} as never,
      clinicService: {} as never,
      catalogRepository: {} as never,
    });

    await expect(
      executor.executeConfirmedWriteAction({
        actionId: 'a-update-patient-invalid-id',
        toolName: 'update_patient',
        payload: {
          patientId: 'not-an-object-id',
          patientName: 'Omar Khalil',
          payload: { phone: '0100' },
        },
        context,
      }),
    ).rejects.toThrow(/invalid patientId/i);

    expect(listPatients).not.toHaveBeenCalled();
    expect(updatePatient).not.toHaveBeenCalled();
  });

  it('collects overdue orders from all pages before returning search_orders results', async () => {
    const listOrders = vi
      .fn()
      .mockResolvedValueOnce({
        items: [
          {
            id: 'order-1',
            orderNumber: 'DL-001',
            dueDate: '2024-01-01',
            status: 'New',
          },
        ],
        meta: { totalItems: 2, page: 1, pageSize: 1, totalPages: 2 },
      })
      .mockResolvedValueOnce({
        items: [
          {
            id: 'order-2',
            orderNumber: 'DL-002',
            dueDate: '2024-01-02',
            status: 'Review',
          },
        ],
        meta: { totalItems: 2, page: 2, pageSize: 1, totalPages: 2 },
      });

    const executor = new AssistantActionExecutor({
      ordersService: { listOrders } as never,
      patientService: {} as never,
      doctorService: {} as never,
      clinicService: {} as never,
      catalogRepository: {} as never,
    });

    const actions = await executor.executeReadActions(
      [
        {
          id: 'a1',
          tool: 'search_orders',
          arguments: { overdue: true, page: 1, pageSize: 1, status: [] },
          dependsOn: [],
        },
      ],
      new Map([
        [
          'a1',
          {
            name: 'search_orders',
            description: 'Search orders',
            argumentsHint: '{}',
            operationType: 'read',
            requiredCapabilities: [],
            capabilityMatchMode: 'all',
            requiresConfirmation: false,
            timeoutMs: 20000,
            auditMetadata: { domain: 'orders', action: 'search' },
          },
        ],
      ]),
      context,
    );

    expect(listOrders).toHaveBeenCalledTimes(2);
    expect(actions[0]?.tool).toBe('search_orders');
    expect((actions[0]?.result as { items: Array<{ id: string }> }).items).toHaveLength(2);
  });

  it('resolves bilingual service names before searching orders', async () => {
    const listOrders = vi.fn().mockResolvedValue({
      items: [],
      meta: { totalItems: 0, page: 1, pageSize: 20, totalPages: 1 },
    });
    const executor = new AssistantActionExecutor({
      ordersService: { listOrders } as never,
      patientService: {} as never,
      doctorService: {} as never,
      clinicService: {} as never,
      catalogRepository: {
        listServices: vi.fn().mockResolvedValue([
          {
            serviceId: 'treatment-plan',
            name: 'Treatment Plan',
          },
        ]),
      } as never,
    });

    await executor.executeReadActions(
      [
        {
          id: 'a1',
          tool: 'search_orders',
          arguments: { service: ['تريتمنت بلان'], status: [] },
          dependsOn: [],
        },
      ],
      new Map([
        [
          'a1',
          {
            name: 'search_orders',
            description: 'Search orders',
            argumentsHint: '{}',
            operationType: 'read',
            requiredCapabilities: [],
            capabilityMatchMode: 'all',
            requiresConfirmation: false,
            timeoutMs: 20000,
            auditMetadata: { domain: 'orders', action: 'search' },
          },
        ],
      ]),
      context,
    );

    expect(listOrders).toHaveBeenCalledWith(
      expect.objectContaining({ serviceIds: ['treatment-plan'] }),
      expect.anything(),
    );
  });

  it('maps search_orders patientName to search query text', async () => {
    const listOrders = vi.fn().mockResolvedValue({
      items: [],
      meta: { totalItems: 0, page: 1, pageSize: 20, totalPages: 1 },
    });
    const executor = new AssistantActionExecutor({
      ordersService: { listOrders } as never,
      patientService: {} as never,
      doctorService: {} as never,
      clinicService: {} as never,
      catalogRepository: {} as never,
    });

    await executor.executeReadActions(
      [
        {
          id: 'a1',
          tool: 'search_orders',
          arguments: { patientName: 'Youssef Mohamed', status: [] },
          dependsOn: [],
        },
      ],
      new Map([
        [
          'a1',
          {
            name: 'search_orders',
            description: 'Search orders',
            argumentsHint: '{}',
            operationType: 'read',
            requiredCapabilities: [],
            capabilityMatchMode: 'all',
            requiresConfirmation: false,
            timeoutMs: 20000,
            auditMetadata: { domain: 'orders', action: 'search' },
          },
        ],
      ]),
      context,
    );

    expect(listOrders).toHaveBeenCalledWith(
      expect.objectContaining({ search: 'Youssef Mohamed' }),
      expect.anything(),
    );
  });

  it('filters search_orders results by exact patientName match', async () => {
    const listOrders = vi.fn().mockResolvedValue({
      items: [
        { id: 'order-seif', orderNumber: 'AI-1', patientName: 'seif' },
        { id: 'order-youssef', orderNumber: 'AI-2', patientName: 'youssef' },
      ],
      meta: { totalItems: 2, page: 1, pageSize: 20, totalPages: 1 },
    });
    const executor = new AssistantActionExecutor({
      ordersService: { listOrders } as never,
      patientService: {} as never,
      doctorService: {} as never,
      clinicService: {} as never,
      catalogRepository: {} as never,
    });

    const actions = await executor.executeReadActions(
      [
        {
          id: 'a1',
          tool: 'search_orders',
          arguments: { patientName: 'سيف', status: [] },
          dependsOn: [],
        },
      ],
      new Map([
        [
          'a1',
          {
            name: 'search_orders',
            description: 'Search orders',
            argumentsHint: '{}',
            operationType: 'read',
            requiredCapabilities: [],
            capabilityMatchMode: 'all',
            requiresConfirmation: false,
            timeoutMs: 20000,
            auditMetadata: { domain: 'orders', action: 'search' },
          },
        ],
      ]),
      context,
    );

    expect((actions[0]?.result as { items: Array<{ id: string }> }).items).toEqual([
      expect.objectContaining({ id: 'order-seif' }),
    ]);
  });

  it('searches all pages before applying patientName filter', async () => {
    const listOrders = vi
      .fn()
      .mockResolvedValueOnce({
        items: [{ id: 'order-youssef', orderNumber: 'AI-2', patientName: 'youssef' }],
        meta: { totalItems: 2, page: 1, pageSize: 1, totalPages: 2 },
      })
      .mockResolvedValueOnce({
        items: [{ id: 'order-seif', orderNumber: 'AI-1', patientName: 'seif' }],
        meta: { totalItems: 2, page: 2, pageSize: 1, totalPages: 2 },
      });

    const executor = new AssistantActionExecutor({
      ordersService: { listOrders } as never,
      patientService: {} as never,
      doctorService: {} as never,
      clinicService: {} as never,
      catalogRepository: {} as never,
    });

    const actions = await executor.executeReadActions(
      [
        {
          id: 'a1',
          tool: 'search_orders',
          arguments: { patientName: 'سيف', page: 1, pageSize: 1, status: [] },
          dependsOn: [],
        },
      ],
      new Map([
        [
          'a1',
          {
            name: 'search_orders',
            description: 'Search orders',
            argumentsHint: '{}',
            operationType: 'read',
            requiredCapabilities: [],
            capabilityMatchMode: 'all',
            requiresConfirmation: false,
            timeoutMs: 20000,
            auditMetadata: { domain: 'orders', action: 'search' },
          },
        ],
      ]),
      context,
    );

    expect(listOrders).toHaveBeenCalledTimes(2);
    expect((actions[0]?.result as { items: Array<{ id: string }> }).items).toEqual([
      expect.objectContaining({ id: 'order-seif' }),
    ]);
  });

  it('accepts update_order creationData.services payload', async () => {
    const updateOrder = vi.fn().mockResolvedValue({ id: 'order-update-1' });
    const replaceSubOrders = vi.fn().mockResolvedValue([]);
    const executor = new AssistantActionExecutor({
      ordersService: {
        updateOrder,
        replaceSubOrders,
      } as never,
      patientService: {} as never,
      doctorService: {} as never,
      clinicService: {} as never,
      catalogRepository: {
        listServices: vi.fn().mockResolvedValue([
          {
            serviceId: 'surgical-guide',
            name: 'Surgical Guide',
            description: 'desc',
            basePrice: 420,
            turnaroundDays: 8,
            scanRequirements: ['CBCT', 'STL'],
          },
        ]),
      } as never,
    });

    await executor.executeConfirmedWriteAction({
      actionId: 'a-update-order-services',
      toolName: 'update_order',
      payload: {
        orderId: '66f100000000000000000777',
        payload: {
          servicesMode: 'replace',
          creationData: {
            services: [{ serviceId: 'surgical-guide', selectedTeeth: [14, 15] }],
          },
        },
      },
      context,
    });

    expect(updateOrder).toHaveBeenCalledWith(
      '66f100000000000000000777',
      expect.objectContaining({
        restoration: 'Implant Crown',
        units: 2,
        amount: 420,
        arch: 'Maxilla',
        creationData: {
          services: [
            expect.objectContaining({
              serviceId: 'surgical-guide',
              selectedTeeth: [14, 15],
            }),
          ],
        },
      }),
      context.scope,
    );
    expect(replaceSubOrders).toHaveBeenCalledWith(
      '66f100000000000000000777',
      [
        expect.objectContaining({
          service: 'Surgical Guide',
          teeth: [14, 15],
          scansTotal: 2,
          creationData: expect.objectContaining({
            serviceId: 'surgical-guide',
            selectedTeeth: [14, 15],
          }),
        }),
      ],
      context.scope,
    );
  });

  it('update_order add mode keeps existing services', async () => {
    const updateOrder = vi.fn().mockResolvedValue({
      id: '66f100000000000000000778',
      priority: 'Normal',
      dueDate: '2026-11-20T00:00:00.000Z',
      notes: '',
    });
    const replaceSubOrders = vi.fn().mockResolvedValue([]);
    const getOrderById = vi.fn().mockResolvedValue({
      id: '66f100000000000000000778',
      creationData: {
        services: [{ serviceId: 'treatment-plan', selectedTeeth: [24] }],
      },
      subOrders: [],
    });
    const executor = new AssistantActionExecutor({
      ordersService: {
        updateOrder,
        replaceSubOrders,
        getOrderById,
      } as never,
      patientService: {} as never,
      doctorService: {} as never,
      clinicService: {} as never,
      catalogRepository: {
        listServices: vi.fn().mockResolvedValue([
          {
            serviceId: 'treatment-plan',
            name: 'Treatment Plan',
            basePrice: 100,
            scanRequirements: [],
          },
          { serviceId: 'fmb', name: 'FMB', basePrice: 200, scanRequirements: [] },
        ]),
      } as never,
    });

    await executor.executeConfirmedWriteAction({
      actionId: 'a-update-order-add-services',
      toolName: 'update_order',
      payload: {
        orderId: '66f100000000000000000778',
        payload: {
          creationData: {
            services: [{ serviceName: 'FMB', selectedTeeth: [25] }],
          },
        },
      },
      context,
    });

    expect(updateOrder).toHaveBeenCalledWith(
      '66f100000000000000000778',
      expect.objectContaining({
        creationData: {
          services: expect.arrayContaining([
            expect.objectContaining({ serviceId: 'treatment-plan', selectedTeeth: [24] }),
            expect.objectContaining({ serviceId: 'fmb', selectedTeeth: [25] }),
          ]),
        },
      }),
      context.scope,
    );
    expect(replaceSubOrders).toHaveBeenCalledWith(
      '66f100000000000000000778',
      expect.arrayContaining([
        expect.objectContaining({
          creationData: expect.objectContaining({ serviceId: 'treatment-plan' }),
        }),
        expect.objectContaining({ creationData: expect.objectContaining({ serviceId: 'fmb' }) }),
      ]),
      context.scope,
    );
  });

  it('update_order add mode merges teeth for the same serviceId and recalculates amount and units', async () => {
    const updateOrder = vi.fn().mockResolvedValue({
      id: '66f100000000000000000779',
      priority: 'Normal',
      dueDate: '2026-11-20T00:00:00.000Z',
      notes: '',
    });
    const executor = new AssistantActionExecutor({
      ordersService: {
        updateOrder,
        replaceSubOrders: vi.fn().mockResolvedValue([]),
        getOrderById: vi.fn().mockResolvedValue({
          id: '66f100000000000000000779',
          creationData: {
            services: [{ serviceId: 'fmb', selectedTeeth: [24] }],
          },
          subOrders: [],
        }),
      } as never,
      patientService: {} as never,
      doctorService: {} as never,
      clinicService: {} as never,
      catalogRepository: {
        listServices: vi
          .fn()
          .mockResolvedValue([
            { serviceId: 'fmb', name: 'FMB', basePrice: 300, scanRequirements: [] },
          ]),
      } as never,
    });

    await executor.executeConfirmedWriteAction({
      actionId: 'a-update-order-merge-same-service',
      toolName: 'update_order',
      payload: {
        orderId: '66f100000000000000000779',
        payload: {
          creationData: {
            services: [{ serviceId: 'fmb', selectedTeeth: [25] }],
          },
        },
      },
      context,
    });

    expect(updateOrder).toHaveBeenCalledWith(
      '66f100000000000000000779',
      expect.objectContaining({
        units: 2,
        amount: 300,
        creationData: {
          services: [expect.objectContaining({ serviceId: 'fmb', selectedTeeth: [24, 25] })],
        },
      }),
      context.scope,
    );
  });

  it('update_order replace mode replaces services', async () => {
    const updateOrder = vi.fn().mockResolvedValue({
      id: '66f100000000000000000780',
      priority: 'Normal',
      dueDate: '2026-11-20T00:00:00.000Z',
      notes: '',
    });
    const getOrderById = vi.fn();
    const executor = new AssistantActionExecutor({
      ordersService: {
        updateOrder,
        replaceSubOrders: vi.fn().mockResolvedValue([]),
        getOrderById,
      } as never,
      patientService: {} as never,
      doctorService: {} as never,
      clinicService: {} as never,
      catalogRepository: {
        listServices: vi.fn().mockResolvedValue([
          {
            serviceId: 'treatment-plan',
            name: 'Treatment Plan',
            basePrice: 100,
            scanRequirements: [],
          },
          { serviceId: 'fmb', name: 'FMB', basePrice: 200, scanRequirements: [] },
        ]),
      } as never,
    });

    await executor.executeConfirmedWriteAction({
      actionId: 'a-update-order-replace-services',
      toolName: 'update_order',
      payload: {
        orderId: '66f100000000000000000780',
        payload: {
          servicesMode: 'replace',
          creationData: {
            services: [{ serviceId: 'fmb', selectedTeeth: [25] }],
          },
        },
      },
      context,
    });

    expect(getOrderById).not.toHaveBeenCalled();
    expect(updateOrder).toHaveBeenCalledWith(
      '66f100000000000000000780',
      expect.objectContaining({
        creationData: {
          services: [expect.objectContaining({ serviceId: 'fmb', selectedTeeth: [25] })],
        },
      }),
      context.scope,
    );
  });

  it('resolves update_order order number into object id before update', async () => {
    const updateOrder = vi.fn().mockResolvedValue({ id: 'order-update-2' });
    const listOrders = vi.fn().mockResolvedValue({
      items: [{ id: '66f100000000000000000888', orderNumber: 'DL-123' }],
      meta: { totalItems: 1, page: 1, pageSize: 20, totalPages: 1 },
    });

    const executor = new AssistantActionExecutor({
      ordersService: {
        listOrders,
        updateOrder,
      } as never,
      patientService: {} as never,
      doctorService: {} as never,
      clinicService: {} as never,
      catalogRepository: {} as never,
    });

    await executor.executeConfirmedWriteAction({
      actionId: 'a-update-order-by-number',
      toolName: 'update_order',
      payload: {
        orderId: 'DL-123',
        payload: { notes: 'updated' },
      },
      context,
    });

    expect(updateOrder).toHaveBeenCalledWith(
      '66f100000000000000000888',
      expect.objectContaining({ notes: 'updated' }),
      context.scope,
    );
  });

  it('accepts update_order draft by patientName and resolves to a unique order id', async () => {
    const listOrders = vi.fn().mockResolvedValue({
      items: [{ id: '66f100000000000000000889', orderNumber: 'DL-124', patientName: 'Youssef' }],
      meta: { totalItems: 1, page: 1, pageSize: 20, totalPages: 1 },
    });
    const executor = new AssistantActionExecutor({
      ordersService: {
        listOrders,
      } as never,
      patientService: {} as never,
      doctorService: {} as never,
      clinicService: {} as never,
      catalogRepository: {} as never,
    });

    const normalized = await executor.validateWriteActionDraft({
      toolName: 'update_order',
      payload: {
        patientName: 'Youssef',
        payload: { status: 'Review' },
      },
      context,
    });

    expect(normalized).toEqual(
      expect.objectContaining({
        orderId: '66f100000000000000000889',
        payload: expect.objectContaining({ status: 'Review' }),
      }),
    );
    expect(listOrders).toHaveBeenCalled();
  });

  describe('generate_report', () => {
    const readTool = {
      name: 'generate_report',
      description: 'Report',
      argumentsHint: '{}',
      operationType: 'read',
      requiredCapabilities: [],
      capabilityMatchMode: 'all',
      requiresConfirmation: false,
      timeoutMs: 20000,
      auditMetadata: { domain: 'orders', action: 'report' },
    } as const;

    const future = new Date(Date.now() + 86_400_000 * 10).toISOString();
    const past = new Date(Date.now() - 86_400_000 * 10).toISOString();
    const orders = [
      {
        id: '1',
        orderNumber: 'A1',
        status: 'Completed',
        amount: 100,
        billed: true,
        billedAmount: 100,
        doctorName: 'Omar Khalil',
        clinicName: 'Smile',
        restoration: 'Crown',
        dueDate: past,
      },
      {
        id: '2',
        orderNumber: 'A2',
        status: 'Production',
        amount: 250.5,
        billed: false,
        doctorName: 'Omar Khalil',
        clinicName: 'Smile',
        restoration: 'Bridge',
        dueDate: past,
      },
      {
        id: '3',
        orderNumber: 'A3',
        status: 'New',
        amount: 50,
        billed: false,
        doctorName: 'Sara Ali',
        clinicName: 'Bright',
        restoration: 'Crown',
        dueDate: future,
      },
      {
        id: '4',
        orderNumber: 'A4',
        status: 'Cancelled',
        amount: 999,
        billed: false,
        doctorName: 'Omar Khalil',
        clinicName: 'Smile',
        restoration: 'Crown',
        dueDate: past,
      },
    ];

    async function run(args: Record<string, unknown>) {
      const listOrders = vi.fn().mockResolvedValue({
        items: orders,
        meta: { totalItems: orders.length, page: 1, pageSize: 100, totalPages: 1 },
      });
      const executor = new AssistantActionExecutor({
        ordersService: { listOrders } as never,
        patientService: {} as never,
        doctorService: {} as never,
        clinicService: {} as never,
        catalogRepository: {} as never,
      });
      const [execution] = await executor.executeReadActions(
        [{ id: 'r1', tool: 'generate_report', arguments: args, dependsOn: [] }],
        new Map([['r1', readTool as never]]),
        context,
      );
      return { execution, listOrders };
    }

    it('returns real totals, excluding cancelled orders from revenue', async () => {
      const { execution, listOrders } = await run({ period: 'this_month' });

      expect(execution?.status).toBe('executed');
      const result = execution?.result as {
        totals: Record<string, number>;
      };
      expect(result.totals.revenue).toBe(400.5);
      expect(result.totals.activeOrders).toBe(3);
      expect(result.totals.billedAmount).toBe(100);
      expect(result.totals.unbilledAmount).toBe(300.5);
      expect(result.totals.cancelledOrders).toBe(1);
      expect(result.totals.cancelledValue).toBe(999);
      expect(result.totals.overdueOrders).toBe(1);
      const query = listOrders.mock.calls[0]?.[0] as { receivedFrom?: Date; receivedTo?: Date };
      expect(query.receivedFrom).toBeInstanceOf(Date);
      expect(query.receivedFrom?.getDate()).toBe(1);
    });

    it('limits the report to one doctor and groups by clinic', async () => {
      const { execution } = await run({ doctorName: 'Omar Khalil', groupBy: 'clinic' });
      const result = execution?.result as {
        totals: Record<string, number>;
        groups: Array<{ key: string; orders: number; revenue: number }>;
      };

      expect(result.totals.revenue).toBe(350.5);
      expect(result.groups).toEqual([{ key: 'Smile', orders: 2, revenue: 350.5 }]);
    });

    it('rejects invalid custom dates instead of guessing', async () => {
      const { execution } = await run({ from: 'not-a-date' });

      expect(execution?.status).toBe('failed');
    });
  });
});
