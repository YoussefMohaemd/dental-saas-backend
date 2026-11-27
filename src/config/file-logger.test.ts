import { describe, expect, it, vi } from 'vitest';

import { createFileLogger, formatFileLogLine, formatNewRequestBanner, generateCorrelationId } from './file-logger';

describe('file-logger', () => {
  it('formats a line as "[ISO timestamp] [LEVEL] fileLogger - message"', () => {
    const timestamp = new Date('2026-11-22T00:00:01.578Z');

    expect(formatFileLogLine('INFO', 'hello', timestamp)).toBe(
      '[2026-11-22T00:00:01.578Z] [INFO] fileLogger - hello\n',
    );
  });

  it('formats the new-request banner exactly like the legacy fileLogger output', () => {
    expect(formatNewRequestBanner('/API/V1/Orders/restOrder/getRestorationOrderById')).toBe(
      '################ New Request /API/V1/Orders/restOrder/getRestorationOrderById #######################',
    );
  });

  it('writes one line per day file named assistant-YYYY-MM-DD.log', async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    const logger = createFileLogger({
      directory: 'logs',
      now: () => new Date('2026-11-22T00:00:01.578Z'),
      write,
    });

    logger.info('################ New Request /api/v1/assistant/messages #######################');
    await flushMicrotasks();

    expect(write).toHaveBeenCalledTimes(1);
    const [filePath, line] = write.mock.calls[0] as [string, string];
    expect(filePath.replace(/\\/g, '/')).toBe('logs/assistant-2026-11-22.log');
    expect(line).toBe(
      '[2026-11-22T00:00:01.578Z] [INFO] fileLogger - ################ New Request /api/v1/assistant/messages #######################\n',
    );
  });

  it('routes info/warn/error/debug to the matching level', async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    const logger = createFileLogger({ now: () => new Date('2026-01-01T00:00:00.000Z'), write });

    logger.warn('careful');
    logger.error('boom');
    logger.debug('details');
    await flushMicrotasks();

    const levels = write.mock.calls.map(([, line]) => (line as string).match(/\[(\w+)\] fileLogger/)?.[1]);
    expect(levels).toEqual(['WARN', 'ERROR', 'DEBUG']);
  });

  it('never throws when the underlying write rejects', async () => {
    const write = vi.fn().mockRejectedValue(new Error('disk full'));
    const logger = createFileLogger({ write });

    expect(() => logger.info('still safe')).not.toThrow();
    await flushMicrotasks();
  });

  it('generates short, unique correlation ids', () => {
    const first = generateCorrelationId();
    const second = generateCorrelationId();

    expect(first).toMatch(/^[0-9a-f]{8}$/);
    expect(first).not.toBe(second);
  });
});

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
