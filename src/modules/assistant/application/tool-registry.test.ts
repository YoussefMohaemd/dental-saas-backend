import { describe, expect, it } from 'vitest';

import { buildAssistantToolRegistry } from './tool-registry';

describe('buildAssistantToolRegistry', () => {
  it('does not expose any delete tool', () => {
    const registry = buildAssistantToolRegistry();

    const deleteTool = registry.list().find((tool) => tool.operationType === 'delete');
    expect(deleteTool).toBeUndefined();
  });

  it('resolves known tools and rejects unknown tools', () => {
    const registry = buildAssistantToolRegistry();

    const searchOrders = registry.get('search_orders');
    expect(searchOrders.name).toBe('search_orders');

    expect(() => registry.get('delete_order')).toThrow('Unknown assistant tool');
  });

  it('documents multilingual person-name order searches', () => {
    const searchOrders = buildAssistantToolRegistry().get('search_orders');

    expect(searchOrders.description).toContain('patient');
    expect(searchOrders.argumentsHint).toContain('Arabic');
    expect(searchOrders.argumentsHint).toContain('common transliteration');
  });

  it('documents direct order detail lookup by a unique patient name', () => {
    const getOrderDetails = buildAssistantToolRegistry().get('get_order_details');

    expect(getOrderDetails.description).toContain('patient name');
    expect(getOrderDetails.description).toContain('unique order');
    expect(getOrderDetails.argumentsHint).toContain('orderId');
    expect(getOrderDetails.argumentsHint).toContain('patientName');
  });

  it('never exposes a create_order tool regardless of create tools flag', () => {
    const registryWithCreateTools = buildAssistantToolRegistry({ createToolsEnabled: true });
    const registryWithoutCreateTools = buildAssistantToolRegistry({ createToolsEnabled: false });

    expect(registryWithCreateTools.list().some((tool) => tool.name === 'create_order')).toBe(
      false,
    );
    expect(() => registryWithCreateTools.get('create_order')).toThrow('Unknown assistant tool');
    expect(() => registryWithoutCreateTools.get('create_order')).toThrow('Unknown assistant tool');
  });

  it('omits create tools when create tools are disabled', () => {
    const registry = buildAssistantToolRegistry({ createToolsEnabled: false });

    expect(registry.list().some((tool) => tool.name === 'create_patient')).toBe(false);
  });

  it('exposes schemas for bilingual entity and service resolution', () => {
    const registry = buildAssistantToolRegistry();

    expect(registry.get('update_order').parameters).toEqual(
      expect.objectContaining({
        type: 'object',
        properties: expect.objectContaining({
          payload: expect.objectContaining({
            type: 'object',
          }),
        }),
      }),
    );
    expect(registry.get('update_patient').parameters).toEqual(
      expect.objectContaining({
        properties: expect.objectContaining({
          patientId: expect.objectContaining({ type: 'string' }),
          patientName: expect.objectContaining({ type: 'string' }),
        }),
      }),
    );
  });

  it('exposes selectedTeeth in update_order service rows', () => {
    const updateOrder = buildAssistantToolRegistry().get('update_order');
    const payload = updateOrder.parameters?.properties?.payload;
    const services =
      payload && 'properties' in payload
        ? (payload.properties as { creationData?: { properties?: { services?: { items?: { properties?: Record<string, unknown> } } } } }).creationData
        : undefined;
    const serviceProperties = services?.properties?.services?.items?.properties;

    expect(serviceProperties).toBeDefined();
    expect(serviceProperties).toHaveProperty('selectedTeeth');
  });

  it('registers generate_report as a read-only tool for business numbers', () => {
    const report = buildAssistantToolRegistry().get('generate_report');

    expect(report.operationType).toBe('read');
    expect(report.requiresConfirmation).toBe(false);
    expect(report.description).toContain('revenue');
    expect(report.argumentsHint).toContain('this_month');
  });

  it('does not expose any create_order tool', () => {
    const names = buildAssistantToolRegistry()
      .list()
      .map((tool) => tool.name);

    expect(names).not.toContain('create_order');
  });
});
