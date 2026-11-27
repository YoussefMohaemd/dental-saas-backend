import { randomUUID } from 'node:crypto';
import { appendFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/**
 * Lightweight text-file logger matching the legacy `fileLogger` line format:
 * `[ISO timestamp] [LEVEL] fileLogger - message`.
 * One file per UTC day under `logs/assistant-YYYY-MM-DD.log` (daily rotation).
 * This is separate from the structured pino logger and is meant to be a
 * human-readable, grep-able trace of each assistant request/step.
 */
export type FileLogLevel = 'INFO' | 'WARN' | 'ERROR' | 'DEBUG';

export interface FileLoggerOptions {
  /** Directory the daily log files are written to. Defaults to `<cwd>/logs`. */
  directory?: string;
  /** Clock override for deterministic tests. */
  now?: () => Date;
  /** Write override for tests; defaults to appending to disk (creating the directory as needed). */
  write?: (filePath: string, line: string) => Promise<void>;
}

export function formatFileLogLine(level: FileLogLevel, message: string, timestamp: Date): string {
  return `[${timestamp.toISOString()}] [${level}] fileLogger - ${message}\n`;
}

async function writeToDisk(filePath: string, line: string): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true });
  await appendFile(filePath, line, 'utf8');
}

export interface FileLogger {
  log(level: FileLogLevel, message: string): void;
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
  debug(message: string): void;
}

export function createFileLogger(options: FileLoggerOptions = {}): FileLogger {
  const directory = options.directory ?? join(process.cwd(), 'logs');
  const now = options.now ?? (() => new Date());
  const write = options.write ?? writeToDisk;

  function filePathFor(date: Date): string {
    const day = date.toISOString().slice(0, 10);
    return join(directory, `assistant-${day}.log`);
  }

  function log(level: FileLogLevel, message: string): void {
    const timestamp = now();
    const line = formatFileLogLine(level, message, timestamp);
    // Logging must never throw into (or slow down) the request path.
    void write(filePathFor(timestamp), line).catch(() => undefined);
  }

  return {
    log,
    info: (message: string) => log('INFO', message),
    warn: (message: string) => log('WARN', message),
    error: (message: string) => log('ERROR', message),
    debug: (message: string) => log('DEBUG', message),
  };
}

/** Process-wide default logger used across the assistant module. */
export const fileLogger: FileLogger = createFileLogger();

/** Convenience function matching the plan's `fileLog(level, message)` signature. */
export function fileLog(level: FileLogLevel, message: string): void {
  fileLogger.log(level, message);
}

/** Formats the `################ New Request <route> ################` banner line. */
export function formatNewRequestBanner(route: string): string {
  return `################ New Request ${route} #######################`;
}

/** Short correlation id so every log line for one request/conversation turn can be traced together. */
export function generateCorrelationId(): string {
  return randomUUID().replace(/-/g, '').slice(0, 8);
}
