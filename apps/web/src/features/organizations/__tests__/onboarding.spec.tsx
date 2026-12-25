import type { FlamaApp } from '@flama/frontend-core';
import { FlamaProvider } from '@flama/frontend-core/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { OnboardingScreen } from '@/features/organizations/screens/onboarding';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: {} }),
  initReactI18next: { type: '3rdParty', init: () => {} },
}));
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useNavigate: () => vi.fn(),
}));

afterEach(cleanup);

/**
 * An invited account whose invitations could not be read was shown a plain
 * "create your workspace", as if nobody had invited it.
 */
it('says the invitations could not be read, and lists them on a retry', async () => {
  const organizations = {
    findAll: vi.fn(async () => []),
    findMyInvitations: vi.fn(async (): Promise<unknown[]> => {
      throw Object.assign(new Error('Internal server error'), { status: 500 });
    }),
  };
  const app = { container: { get: () => organizations } } as unknown as FlamaApp;
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <FlamaProvider app={app}>
        <OnboardingScreen />
      </FlamaProvider>
    </QueryClientProvider>,
  );

  const retry = await screen.findByRole('button', { name: 'common.retry' });
  expect(screen.getByRole('alert').textContent).toContain('onboarding.invitation.loadFailed');

  organizations.findMyInvitations.mockResolvedValue([{ id: 'inv-1', organizationRole: 'member' }]);
  fireEvent.click(retry);
  await screen.findByRole('button', { name: 'onboarding.invitation.join' });
  expect(screen.queryByRole('alert')).toBeNull();
});
