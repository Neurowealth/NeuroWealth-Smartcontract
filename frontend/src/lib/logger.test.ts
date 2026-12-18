import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { logger } from './logger';

describe('frontend logger (#1338)', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.NEXT_PUBLIC_LOG_LEVEL;
    delete process.env.NEXT_PUBLIC_DEBUG_LOGS;
  });

  afterEach(() => {
    process.env = originalEnv;
    vi.restoreAllMocks();
  });

  it('suppresses debug and info logs in production by default', () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
    const debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    logger.debug('debug msg');
    logger.info('info msg');
    logger.warn('warn msg');

    expect(debugSpy).not.toHaveBeenCalled();
    expect(infoSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith('warn msg');
  });

  it('emits debug logs in production when NEXT_PUBLIC_DEBUG_LOGS is true', () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
    process.env.NEXT_PUBLIC_DEBUG_LOGS = 'true';
    const debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => {});

    logger.debug('trace detail', { ok: true });

    expect(debugSpy).toHaveBeenCalledWith('trace detail', { ok: true });
  });

  it('honors NEXT_PUBLIC_LOG_LEVEL=silent across all levels', () => {
    process.env.NEXT_PUBLIC_LOG_LEVEL = 'silent';
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    logger.warn('w');
    logger.error('e');

    expect(warnSpy).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });
});
