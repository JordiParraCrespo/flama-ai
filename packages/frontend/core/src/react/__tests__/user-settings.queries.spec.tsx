import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { FlamaApp } from '../../di/flama-app';
import { FlamaProvider } from '../context';
import { userSettingsKeys, useUpdateUserSettings, useUserSettings } from '../user-settings.queries';

const SAVED = {
  userId: 'user-1',
  theme: 'dark',
  locale: 'en',
  density: 'comfortable',
  weeklyDigest: true,
  productUpdates: false,
  createdAt: new Date('2026-09-01T10:00:00Z'),
  updatedAt: new Date('2026-09-01T10:00:00Z'),
};

function setup() {
  const userSettings = {
    get: vi.fn().mockResolvedValue(SAVED),
    update: vi.fn().mockResolvedValue(SAVED),
  };
  const app = { userSettings } as unknown as FlamaApp;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <FlamaProvider app={app}>{children}</FlamaProvider>
    </QueryClientProvider>
  );
  return { wrapper, userSettings, queryClient };
}

describe('user settings', () => {
  it('reads the preferences through the kernel service', async () => {
    const { wrapper, userSettings } = setup();

    const { result } = renderHook(() => useUserSettings(), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(userSettings.get).toHaveBeenCalled();
  });

  it('lays the change over what is stored now, not over the copy on screen', async () => {
    // The digest was switched off on another device after this one read the
    // document. The endpoint replaces all of it, so sending the copy on screen
    // with a new density would switch the digest back on.
    const { wrapper, userSettings, queryClient } = setup();
    queryClient.setQueryData(userSettingsKeys.me(), SAVED);
    userSettings.get.mockResolvedValue({ ...SAVED, weeklyDigest: false });
    const { result } = renderHook(() => useUpdateUserSettings(), { wrapper });

    act(() => result.current.mutate({ density: 'compact' }));

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(userSettings.update).toHaveBeenCalledWith({
      theme: 'dark',
      locale: 'en',
      density: 'compact',
      weeklyDigest: false,
      productUpdates: false,
    });
  });

  it('is not undone by a read that left before the save', async () => {
    const { wrapper, userSettings, queryClient } = setup();
    let answer: (stale: unknown) => void = () => {};
    userSettings.get.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    renderHook(() => useUserSettings(), { wrapper });
    const { result } = renderHook(() => useUpdateUserSettings(), { wrapper });

    act(() => result.current.mutate({ density: 'compact' }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    await act(async () => answer({ ...SAVED, theme: 'light' }));

    expect(queryClient.getQueryData(userSettingsKeys.me())).toEqual(SAVED);
  });

  it('shows the saved document', async () => {
    const { wrapper, userSettings, queryClient } = setup();
    const { result } = renderHook(() => useUpdateUserSettings(), { wrapper });

    const dto = {
      theme: 'dark',
      locale: 'en',
      density: 'compact',
      weeklyDigest: false,
      productUpdates: true,
    } as const;
    act(() => result.current.mutate(dto));

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(userSettings.update).toHaveBeenCalledWith(dto);
    expect(queryClient.getQueryData(userSettingsKeys.me())).toBe(SAVED);
  });
});
