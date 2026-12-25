import { UserSessionEntity } from '@flama/frontend-consumer';
import type { FlamaApp } from '@flama/frontend-core';
import { FlamaProvider } from '@flama/frontend-core/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SessionList } from '@/features/profile/sections/session-list';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: {} }),
  initReactI18next: { type: '3rdParty', init: () => {} },
}));

afterEach(cleanup);

const at = new Date('2026-09-26T10:00:00Z');
const device = (id: string) =>
  new UserSessionEntity(id, null, 'Mozilla/5.0', false, at, at, new Date('2027-01-01T00:00:00Z'));

/**
 * A revoke still on its way when its dialog is dismissed answers while another
 * device's dialog is open. Closing whichever dialog is open would read as that
 * second device having been signed out.
 */
it('keeps the open dialog when a dismissed one answers late', async () => {
  let answer: () => void = () => {};
  const profile = {
    getSessions: vi.fn(async () => [device('laptop'), device('phone')]),
    revokeSession: vi.fn(() => new Promise<void>((resolve) => (answer = resolve))),
  };
  const app = { container: { get: () => profile } } as unknown as FlamaApp;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <FlamaProvider app={app}>
        <SessionList />
      </FlamaProvider>
    </QueryClientProvider>,
  );
  const open = (row: number) =>
    fireEvent.click(screen.getAllByRole('button', { name: 'profile.sessions.signOut' })[row]);
  const inDialog = (name: string) =>
    [...screen.getByRole('dialog').querySelectorAll('button')].find(
      (button) => button.textContent === name,
    ) as HTMLButtonElement;

  await screen.findAllByRole('button', { name: 'profile.sessions.signOut' });
  open(0);
  await screen.findByRole('dialog');
  fireEvent.click(inDialog('profile.sessions.signOut'));
  await waitFor(() => expect(profile.revokeSession).toHaveBeenCalledWith('laptop'));
  fireEvent.click(inDialog('common.cancel'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

  open(1);
  await screen.findByRole('dialog');
  await act(async () => answer());
  await waitFor(() => expect(profile.getSessions).toHaveBeenCalledTimes(2));

  expect(screen.queryByRole('dialog')).not.toBeNull();
  fireEvent.click(inDialog('profile.sessions.signOut'));
  await waitFor(() => expect(profile.revokeSession).toHaveBeenLastCalledWith('phone'));
  await act(async () => answer());
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});
