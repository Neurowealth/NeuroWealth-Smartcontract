import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { createClientMock } = vi.hoisted(() => ({
  createClientMock: vi.fn(() => ({ __fakeClient: true })),
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: createClientMock,
}));

/** Fresh module instance per test so the memoised client never leaks across cases. */
async function loadModule() {
  vi.resetModules();
  return import('./supabase');
}

describe('supabase configuration', () => {
  beforeEach(() => {
    createClientMock.mockClear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('reports unconfigured and builds no client when both env vars are missing', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', '');

    const { getSupabase, isSupabaseConfigured } = await loadModule();

    expect(isSupabaseConfigured()).toBe(false);
    expect(getSupabase()).toBeNull();
    expect(createClientMock).not.toHaveBeenCalled();
  });

  it('builds no client when only the URL is set', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', '');

    const { getSupabase, isSupabaseConfigured } = await loadModule();

    expect(isSupabaseConfigured()).toBe(false);
    expect(getSupabase()).toBeNull();
    expect(createClientMock).not.toHaveBeenCalled();
  });

  it('builds no client when only the anon key is set', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key');

    const { getSupabase, isSupabaseConfigured } = await loadModule();

    expect(isSupabaseConfigured()).toBe(false);
    expect(getSupabase()).toBeNull();
    expect(createClientMock).not.toHaveBeenCalled();
  });

  it('treats blank/whitespace values as unconfigured', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '   ');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', '  \t');

    const { getSupabase, isSupabaseConfigured } = await loadModule();

    expect(isSupabaseConfigured()).toBe(false);
    expect(getSupabase()).toBeNull();
    expect(createClientMock).not.toHaveBeenCalled();
  });

  it('creates the client once both vars are present', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key');

    const { getSupabase, isSupabaseConfigured } = await loadModule();

    expect(isSupabaseConfigured()).toBe(true);
    expect(getSupabase()).not.toBeNull();
    expect(createClientMock).toHaveBeenCalledTimes(1);
    expect(createClientMock).toHaveBeenCalledWith(
      'https://example.supabase.co',
      'anon-key',
    );
  });

  it('memoises the client across calls', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key');

    const { getSupabase } = await loadModule();

    const first = getSupabase();
    const second = getSupabase();

    expect(first).toBe(second);
    expect(createClientMock).toHaveBeenCalledTimes(1);
  });

  it('never constructs a client from empty-string credentials', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', '');

    const { getSupabase } = await loadModule();
    getSupabase();

    for (const call of createClientMock.mock.calls) {
      const [url, key] = call as unknown as [string, string];
      expect(url).not.toBe('');
      expect(key).not.toBe('');
    }
  });
});
