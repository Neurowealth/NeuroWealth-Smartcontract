import { publicConfig } from './config';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'silent';

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 50,
};

function resolveConfiguredLevel(): LogLevel {
  const configured = publicConfig.logLevel;
  if (configured) {
    return configured;
  }
  if (publicConfig.debugLogs) {
    return 'debug';
  }
  return process.env.NODE_ENV === 'production' ? 'warn' : 'debug';
}

function shouldLog(level: Exclude<LogLevel, 'silent'>): boolean {
  return LEVEL_WEIGHT[level] >= LEVEL_WEIGHT[resolveConfiguredLevel()];
}

export const logger = {
  debug(...args: unknown[]): void {
    if (shouldLog('debug')) {
      console.debug(...args);
    }
  },
  info(...args: unknown[]): void {
    if (shouldLog('info')) {
      console.info(...args);
    }
  },
  warn(...args: unknown[]): void {
    if (shouldLog('warn')) {
      console.warn(...args);
    }
  },
  error(...args: unknown[]): void {
    if (shouldLog('error')) {
      console.error(...args);
    }
  },
};
