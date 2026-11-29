import { Types } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';

import {
  APPLICATION_ERROR_CODES,
  ApplicationError,
} from '../../../shared/application/errors/application-error';
import { ActionPlanner } from './action-planner';
import { runAgentLoop } from './assistant-agent-loop';
import { PermissionGuard } from './permission-guard';
import { buildAssistantToolRegistry } from './tool-registry';

const principal = {
  tenantId: '66f100000000000000000001',
  userId: '66f1000000000000000000aa',
  roles: ['staff'] as string[],
  scope: {
    tenantId: new Types.ObjectId('66f100000000000000000001'),
    userId: new Types.ObjectId('66f1000000000000000000aa'),
    roles: ['staff'],
    isAdmin: false,
    isDoctor: false,
    isTechnician: false,
    isStaff: true,
    isManager: false,
  },
};

describe('runAgentLoop', () => {
  it('uses exactly one model call for simple read requests', async () => {
    const completeRound = vi.fn().mockResolvedValueOnce({
      reply: 'Done',
      actions: [{ id: 'a1', tool: 'search_orders', arguments: { overdue: true }, dependsOn: [] }],
    });

    const result = await runAgentLoop(
      {
        content: 'show overdue orders',
        history: [],
        principal,
        maxRounds: 4,
      },
      {
        completeRound,
        actionPlanner: new ActionPlanner({ maxActionsPerMessage: 8, maxPlanningRounds: 4 }),
        toolRegistry: buildAssistantToolRegistry(),
        permissionGuard: new PermissionGuard(),
        actionExecutor: {
          executeReadActions: vi.fn().mockResolvedValue([
            { actionId: 'a1', tool: 'search_orders', status: 'executed', result: { items: [] } },
          ]),
          validateWriteActionDraft: vi.fn(),
        } as never,
      },
    );

    expect(completeRound).toHaveBeenCalledTimes(1);
    expect(result.pendingDrafts).toHaveLength(0);
    expect(result.rounds).toBe(1);
  });

  it('does not execute catalog reads that are unrelated to a clinic creation question', async () => {
    const completeRound = vi
      .fn()
      .mockResolvedValueOnce({
        reply: 'Assistant planned tool execution.',
        actions: [
          { id: 'company', tool: 'get_company_info', arguments: {}, dependsOn: [] },
          { id: 'standards', tool: 'get_submission_standards', arguments: {}, dependsOn: [] },
        ],
      })
      .mockResolvedValueOnce({
        reply: 'اذكر اسم العيادة والمدينة والعنوان والهاتف والبريد ومدير الحساب.',
        actions: [],
      });
    const executeReadActions = vi.fn().mockResolvedValue([]);

    const result = await runAgentLoop(
      {
        content: 'ايه البيانات اللي محتاجها عشان أعمل كلينيت جديدة؟',
        history: [],
        principal,
        maxRounds: 4,
      },
      {
        completeRound,
        actionPlanner: new ActionPlanner({ maxActionsPerMessage: 8, maxPlanningRounds: 4 }),
        toolRegistry: buildAssistantToolRegistry(),
        permissionGuard: new PermissionGuard(),
        actionExecutor: {
          executeReadActions,
          validateWriteActionDraft: vi.fn(),
        } as never,
      },
    );

    expect(executeReadActions).toHaveBeenCalledWith(
      [],
      expect.any(Map),
      expect.objectContaining({ tenantId: principal.tenantId }),
    );
    expect(result.reply).toContain('اسم العيادة');
    expect(result.executions).toHaveLength(0);
    expect(completeRound).toHaveBeenCalledTimes(2);
  });

  it('for write intent, executes read then drafts write on next round', async () => {
    const completeRound = vi
      .fn()
      .mockResolvedValueOnce({
        reply: 'Searching',
        actions: [{ id: 'a1', tool: 'search_orders', arguments: { patientName: 'seif' }, dependsOn: [] }],
      })
      .mockResolvedValueOnce({
        reply: 'Prepared',
        actions: [
          {
            id: 'a2',
            tool: 'update_order',
            arguments: {
              orderId: '66f100000000000000000777',
              payload: { creationData: { services: [{ serviceId: 'fmb', selectedTeeth: [25] }] } },
            },
            dependsOn: [],
          },
        ],
      });
    const validateWriteActionDraft = vi.fn().mockResolvedValue({
      orderId: '66f100000000000000000777',
      payload: { creationData: { services: [{ serviceId: 'fmb', selectedTeeth: [25] }] } },
    });
    const result = await runAgentLoop(
      {
        content: 'add FMB to tooth 25 for seif',
        history: [],
        principal,
        maxRounds: 4,
      },
      {
        completeRound,
        actionPlanner: new ActionPlanner({ maxActionsPerMessage: 8, maxPlanningRounds: 4 }),
        toolRegistry: buildAssistantToolRegistry(),
        permissionGuard: new PermissionGuard(),
        actionExecutor: {
          executeReadActions: vi
            .fn()
            .mockResolvedValue([{ actionId: 'a1', tool: 'search_orders', status: 'executed', result: { items: [{ id: 'o1' }] } }]),
          validateWriteActionDraft,
        } as never,
      },
    );

    expect(completeRound).toHaveBeenCalledTimes(2);
    expect(validateWriteActionDraft).toHaveBeenCalledTimes(1);
    expect(result.pendingDrafts).toHaveLength(1);
    expect(result.pendingDrafts[0]?.tool).toBe('update_order');
  });

  it('continues Arabic create-and-attach requests after resolving the clinic', async () => {
    const completeRound = vi
      .fn()
      .mockResolvedValueOnce({
        reply: 'Searching for the clinic',
        actions: [
          {
            id: 'clinic-search',
            tool: 'search_clinics',
            arguments: { search: 'Dental Care Clinic 2' },
            dependsOn: [],
          },
        ],
      })
      .mockResolvedValueOnce({
        reply: 'Preparing the doctor',
        actions: [
          {
            id: 'doctor-create',
            tool: 'create_doctor',
            arguments: {
              payload: {
                name: 'Youssef',
                specialty: 'General Dentistry',
                clinicId: '66f100000000000000000123',
              },
            },
            dependsOn: [],
          },
        ],
      });

    const result = await runAgentLoop(
      {
        content: 'أعمل لي الدكتور جديد باسم يوسف واربطه بكلينيك دينتال كير كلينيك تو',
        history: [],
        principal,
        maxRounds: 4,
      },
      {
        completeRound,
        actionPlanner: new ActionPlanner({ maxActionsPerMessage: 8, maxPlanningRounds: 4 }),
        toolRegistry: buildAssistantToolRegistry(),
        permissionGuard: new PermissionGuard(),
        actionExecutor: {
          executeReadActions: vi.fn().mockResolvedValue([
            {
              actionId: 'clinic-search',
              tool: 'search_clinics',
              status: 'executed',
              result: { items: [{ id: '66f100000000000000000123', name: 'Dental Care Clinic 2' }] },
            },
          ]),
          validateWriteActionDraft: vi.fn().mockResolvedValue({
            payload: {
              name: 'Youssef',
              specialty: 'General Dentistry',
              clinicId: '66f100000000000000000123',
            },
          }),
        } as never,
      },
    );

    expect(completeRound).toHaveBeenCalledTimes(2);
    expect(result.pendingDrafts).toHaveLength(1);
    expect(result.pendingDrafts[0]?.tool).toBe('create_doctor');
  });

  it('asks for missing Arabic doctor fields instead of exposing validation errors', async () => {
    const completeRound = vi
      .fn()
      .mockResolvedValueOnce({
        reply: 'Preparing the doctor',
        actions: [
          {
            id: 'doctor-create',
            tool: 'create_doctor',
            arguments: {
              payload: {
                name: 'Youssef',
                clinicId: '66f100000000000000000123',
              },
            },
            dependsOn: [],
          },
        ],
      })
      .mockResolvedValueOnce({
        reply: 'ما هو تخصص الدكتور وإيميله ورقم تليفونه وتاريخ انضمامه؟',
        actions: [],
      });
    const validationError = new ApplicationError({
      message: 'Assistant tool arguments are invalid',
      statusCode: 400,
      code: APPLICATION_ERROR_CODES.VALIDATION_ERROR,
      expose: true,
      details: {
        tool: 'create_doctor.payload',
        issues: [
          { path: 'specialty', message: 'Required' },
          { path: 'email', message: 'Required' },
          { path: 'phone', message: 'Required' },
          { path: 'joinedDate', message: 'Required' },
        ],
      },
    });

    const result = await runAgentLoop(
      {
        content: 'أعمل لي الدكتور جديد باسم يوسف واربطه بكلينيك دينتال كير كلينيك ثري',
        history: [],
        principal,
        maxRounds: 4,
      },
      {
        completeRound,
        actionPlanner: new ActionPlanner({ maxActionsPerMessage: 8, maxPlanningRounds: 4 }),
        toolRegistry: buildAssistantToolRegistry(),
        permissionGuard: new PermissionGuard(),
        actionExecutor: {
          executeReadActions: vi.fn().mockResolvedValue([]),
          validateWriteActionDraft: vi.fn().mockRejectedValue(validationError),
        } as never,
      },
    );

    expect(completeRound).toHaveBeenCalledTimes(2);
    expect(result.pendingDrafts).toHaveLength(0);
    expect(result.reply).toBe('ما هو تخصص الدكتور وإيميله ورقم تليفونه وتاريخ انضمامه؟');
    expect(result.reply).not.toContain('Assistant tool arguments are invalid');
  });

  it('stops when the model repeats an already successful read action', async () => {
    const completeRound = vi.fn().mockResolvedValue({
      reply: 'Assistant planned tool execution.',
      actions: [
        {
          id: 'tool-1',
          tool: 'get_order_details',
          arguments: { patientName: 'seif' },
          dependsOn: [],
        },
      ],
    });
    const executeReadActions = vi.fn().mockResolvedValue([
      {
        actionId: 'tool-1',
        tool: 'get_order_details',
        status: 'executed',
        result: { orderNumber: 'AI-463233', patientName: 'seif' },
      },
    ]);

    const result = await runAgentLoop(
      {
        content: 'show the order for patient seif',
        history: [],
        principal,
        maxRounds: 4,
      },
      {
        completeRound,
        actionPlanner: new ActionPlanner({ maxActionsPerMessage: 8, maxPlanningRounds: 4 }),
        toolRegistry: buildAssistantToolRegistry(),
        permissionGuard: new PermissionGuard(),
        actionExecutor: {
          executeReadActions,
          validateWriteActionDraft: vi.fn(),
        } as never,
      },
    );

    expect(completeRound).toHaveBeenCalledTimes(1);
    expect(executeReadActions).toHaveBeenCalledTimes(1);
    expect(result.reply).toBe('Assistant planned tool execution.');
    expect(result.executions).toHaveLength(1);
    expect(result.rounds).toBe(1);
  });

  it('creates a confirmed workflow draft from one unique search result', async () => {
    const completeRound = vi.fn().mockResolvedValue({
      reply: 'Preparing workflow update',
      actions: [
        {
          id: 'a1',
          tool: 'search_orders',
          arguments: { patientName: 'Youssef' },
          dependsOn: [],
        },
      ],
    });

    const result = await runAgentLoop(
      {
        content: 'Change workflow order patient name Youssef from review to design',
        history: [],
        principal,
        maxRounds: 4,
      },
      {
        completeRound,
        actionPlanner: new ActionPlanner({ maxActionsPerMessage: 8, maxPlanningRounds: 4 }),
        toolRegistry: buildAssistantToolRegistry(),
        permissionGuard: new PermissionGuard(),
        actionExecutor: {
          executeReadActions: vi.fn().mockResolvedValue([
            {
              actionId: 'a1',
              tool: 'search_orders',
              status: 'executed',
              result: { items: [{ id: 'order-1', status: 'Review' }] },
            },
          ]),
          validateWriteActionDraft: vi.fn().mockResolvedValue({
            orderId: 'order-1',
            payload: { status: 'Design' },
          }),
        } as never,
      },
    );

    expect(completeRound).toHaveBeenCalledTimes(1);
    expect(result.pendingDrafts).toEqual([
      expect.objectContaining({
        tool: 'update_order',
        arguments: { orderId: 'order-1', payload: { status: 'Design' } },
      }),
    ]);
  });

  it('creates the workflow draft from its matching search in a multi-action request', async () => {
    const completeRound = vi.fn().mockResolvedValue({
      reply: 'Preparing all requested actions',
      actions: [
        { id: 'doctor-search', tool: 'search_orders', arguments: { doctorName: 'Dina Khaled' }, dependsOn: [] },
        { id: 'patient-details', tool: 'search_orders', arguments: { patientName: 'Tarek Fathy' }, dependsOn: [] },
        { id: 'workflow-search', tool: 'search_orders', arguments: { patientName: 'Youssef' }, dependsOn: [] },
      ],
    });

    const result = await runAgentLoop(
      {
        content:
          'Get all orders for doctor Dina Khaled\nGet order details for patient Tarek Fathy\nChange workflow order patient name Youssef from review to design',
        history: [],
        principal,
        maxRounds: 4,
      },
      {
        completeRound,
        actionPlanner: new ActionPlanner({ maxActionsPerMessage: 8, maxPlanningRounds: 4 }),
        toolRegistry: buildAssistantToolRegistry(),
        permissionGuard: new PermissionGuard(),
        actionExecutor: {
          executeReadActions: vi.fn().mockResolvedValue([
            {
              actionId: 'explicit-doctor-orders',
              tool: 'search_orders',
              status: 'executed',
              result: { items: [{ id: 'doctor-order', status: 'Review' }, { id: 'doctor-order-2', status: 'Design' }] },
            },
            {
              actionId: 'explicit-patient-details',
              tool: 'search_orders',
              status: 'executed',
              result: { items: [{ id: 'patient-order', status: 'Review' }] },
            },
            {
              actionId: 'explicit-workflow-search',
              tool: 'search_orders',
              status: 'executed',
              result: { items: [{ id: 'workflow-order', status: 'Review' }] },
            },
          ]),
          validateWriteActionDraft: vi.fn().mockResolvedValue({
            orderId: 'workflow-order',
            payload: { status: 'Design' },
          }),
        } as never,
      },
    );

    expect(completeRound).toHaveBeenCalledTimes(1);
    expect(result.pendingDrafts[0]).toEqual(
      expect.objectContaining({
        tool: 'update_order',
        arguments: { orderId: 'workflow-order', payload: { status: 'Design' } },
      }),
    );
  });

  it('stops when max rounds are reached', async () => {
    const result = await runAgentLoop(
      {
        content: 'عدل طلب سيف',
        history: [],
        principal,
        maxRounds: 2,
      },
      {
        completeRound: vi.fn().mockResolvedValue({
          reply: 'still searching',
          actions: [{ id: 'a1', tool: 'search_orders', arguments: { patientName: 'seif' }, dependsOn: [] }],
        }),
        actionPlanner: new ActionPlanner({ maxActionsPerMessage: 8, maxPlanningRounds: 4 }),
        toolRegistry: buildAssistantToolRegistry(),
        permissionGuard: new PermissionGuard(),
        actionExecutor: {
          executeReadActions: vi.fn().mockResolvedValue([
            {
              actionId: 'a1',
              tool: 'search_orders',
              status: 'failed',
              error: 'temporary failure',
            },
          ]),
          validateWriteActionDraft: vi.fn(),
        } as never,
      },
    );

    expect(result.rounds).toBe(2);
    expect(result.reply).toContain('تعذر إكمال الطلب');
  });

  it('rejects multiple write actions in one round', async () => {
    await expect(
      runAgentLoop(
        {
          content: 'create and update',
          history: [],
          principal,
          maxRounds: 4,
        },
        {
          completeRound: vi.fn().mockResolvedValue({
            reply: 'draft',
            actions: [
              { id: 'a1', tool: 'create_patient', arguments: { payload: { name: 'A' } }, dependsOn: [] },
              { id: 'a2', tool: 'update_order', arguments: { orderId: 'o1', payload: { notes: 'x' } }, dependsOn: [] },
            ],
          }),
          actionPlanner: new ActionPlanner({ maxActionsPerMessage: 8, maxPlanningRounds: 4 }),
          toolRegistry: buildAssistantToolRegistry(),
          permissionGuard: new PermissionGuard(),
          actionExecutor: {
            executeReadActions: vi.fn().mockResolvedValue([]),
            validateWriteActionDraft: vi.fn(),
          } as never,
        },
      ),
    ).rejects.toThrow('Only one write action is allowed per assistant message');
  });
});
