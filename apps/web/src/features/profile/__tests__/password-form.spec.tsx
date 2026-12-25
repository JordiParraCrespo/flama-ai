import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PasswordForm } from '@/features/profile/forms/password-form';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: '3rdParty', init: () => {} },
}));

afterEach(cleanup);

const FIELDS = ['current', 'new', 'confirm'] as const;
const field = (name: (typeof FIELDS)[number]) =>
  screen.getByLabelText<HTMLInputElement>(`profile.password.${name}`);
const fill = (current: string, next: string) => {
  fireEvent.change(field('current'), { target: { value: current } });
  fireEvent.change(field('new'), { target: { value: next } });
  fireEvent.change(field('confirm'), { target: { value: next } });
  fireEvent.click(screen.getByRole('button', { name: 'profile.password.submit' }));
};

describe('PasswordForm', () => {
  /**
   * A form reset that reaches the form's values and not its inputs leaves both
   * passwords in the DOM after a change that worked, and the next one is typed
   * into inputs the form no longer reads.
   */
  it('empties its inputs once the password is changed, and takes another change', async () => {
    const onSubmit = vi.fn(async () => {});
    render(<PasswordForm isPending={false} onSubmit={onSubmit} />);

    fill('first-password', 'second-password');
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(FIELDS.map((name) => field(name).value)).toEqual(['', '', '']));

    fill('second-password', 'third-password');
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
    expect(onSubmit).toHaveBeenLastCalledWith({
      currentPassword: 'second-password',
      newPassword: 'third-password',
      confirmPassword: 'third-password',
    });
  });
});
