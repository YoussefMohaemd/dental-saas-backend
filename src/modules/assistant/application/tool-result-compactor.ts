export function compactToolResult(tool: string, result: unknown): unknown {
  if (!result || typeof result !== 'object') {
    return result;
  }

  if (Array.isArray(result)) {
    return result.slice(0, 20).map((entry) => compactToolResult(tool, entry));
  }

  const asRecord = result as Record<string, unknown>;
  const compacted: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(asRecord)) {
    if (key === 'creationData' && value && typeof value === 'object') {
      const creationData = value as Record<string, unknown>;
      const services = Array.isArray(creationData.services)
        ? creationData.services.slice(0, 20).map((service) => {
            if (!service || typeof service !== 'object') {
              return service;
            }
            const row = service as Record<string, unknown>;
            return {
              ...(typeof row.serviceId === 'string' ? { serviceId: row.serviceId } : {}),
              ...(Array.isArray(row.selectedTeeth)
                ? { selectedTeeth: row.selectedTeeth.slice(0, 20) }
                : {}),
            };
          })
        : undefined;
      compacted.creationData = services ? { services } : {};
      continue;
    }

    if (Array.isArray(value)) {
      compacted[key] = value.slice(0, 20).map((entry) => compactToolResult(tool, entry));
      continue;
    }

    if (value && typeof value === 'object') {
      compacted[key] = compactToolResult(tool, value);
      continue;
    }

    compacted[key] = value;
  }
  return compacted;
}
