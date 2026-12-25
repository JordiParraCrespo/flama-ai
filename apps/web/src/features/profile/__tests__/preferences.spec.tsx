import type { FlamaApp } from '@flama/frontend-core';
import { FlamaProvider } from '@flama/frontend-core/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PreferencesSection } from '@/features/profile/sections/preferences';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
  initReactI18next: { type: '3rdParty', init: () => {} },
}));

afterEach(cleanup);

const SAVED = {
  theme: 'system',
  locale: 'en',
  density: 'compact',
  weeklyDigest: false,
  productUpdates: true,
};

function openPane(get: () => Promise<unknown>) {
  const userSettings = { get: vi.fn(get), update: vi.fn(async (dto: object) => dto) };
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <FlamaProvider app={{ userSettings } as unknown as FlamaApp}>
        <PreferencesSection />
      </FlamaProvider>
    </QueryClientProvider>,
  );
  return userSettings;
}
const digest = () => screen.queryByRole('switch', { name: 'profile.preferences.weeklyDigest' });

describe('PreferencesSection', () => {
  it('draws a failed read as a failure, never as the defaults', async () => {
    // Drawn over the defaults, the first switch moved saved them all: a read
    // that failed cost the person every preference they had chosen.
    const userSettings = openPane(() => Promise.reject(new Error('offline')));
    const retry = await screen.findByRole('button', { name: 'common.retry' });
    expect(digest()).toBeNull();

    userSettings.get.mockResolvedValue(SAVED);
    fireEvent.click(retry);
    await waitFor(() => expect(digest()?.getAttribute('aria-checked')).toBe('false'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('changes the switch that moved and nothing else', async () => {
    const userSettings = openPane(async () => SAVED);
    await waitFor(() => expect(digest()).not.toBeNull());
    fireEvent.click(digest() as HTMLElement);

    // The browser shows the light theme; the stored one stays as it was.
    await waitFor(() =>
      expect(userSettings.update).toHaveBeenCalledWith({ ...SAVED, weeklyDigest: true }),
    );
  });
});
