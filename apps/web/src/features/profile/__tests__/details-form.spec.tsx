import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DetailsForm, type DetailsFormValues } from '@/features/profile/forms/details-form';

/**
 * The details card follows the saved profile, so a refetch (a window focus, a
 * picture uploaded from the card above) reaches it while it is typed in. What
 * breaks this: resetting every field when one saved value moves, sending the
 * fields nobody edited, or registering the inputs in a way the React Compiler
 * keeps across a reset, which leaves them showing one text and saving another.
 */
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: '3rdParty', init: () => {} },
}));

afterEach(cleanup);

const SAVED: DetailsFormValues = { firstName: 'Ada', lastName: 'Byron', phone: '', jobTitle: '' };

const field = (name: keyof DetailsFormValues) =>
  screen.getByLabelText<HTMLInputElement>(`profile.details.${name}`);
const type = (name: keyof DetailsFormValues, value: string) =>
  fireEvent.change(field(name), { target: { value } });
const button = (name: 'save' | 'cancel') =>
  screen.getByRole<HTMLButtonElement>('button', { name: `profile.details.${name}` });

function openCard() {
  const onSubmit = vi.fn(
    async (changes: Partial<DetailsFormValues>): Promise<DetailsFormValues> => ({
      ...SAVED,
      ...changes,
    }),
  );
  const card = (values: DetailsFormValues) => (
    <DetailsForm values={values} email="ada@example.com" isPending={false} onSubmit={onSubmit} />
  );
  const { rerender } = render(card(SAVED));
  return {
    onSubmit,
    refresh: (change: Partial<DetailsFormValues>) => rerender(card({ ...SAVED, ...change })),
  };
}

describe('DetailsForm', () => {
  it('keeps what was typed through a refresh, takes the rest, and sends only the edit', async () => {
    const { onSubmit, refresh } = openCard();
    type('firstName', 'Augusta');
    refresh({ lastName: 'Lovelace' });

    expect(field('firstName').value).toBe('Augusta');
    expect(field('lastName').value).toBe('Lovelace');
    fireEvent.click(button('save'));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ firstName: 'Augusta' }));
  });

  it('cancels to the profile as it is now, and is typed in again', async () => {
    const { onSubmit, refresh } = openCard();
    type('firstName', 'Augusta');
    refresh({ firstName: 'Ada B.' });
    fireEvent.click(button('cancel'));

    await waitFor(() => expect(field('firstName').value).toBe('Ada B.'));
    expect(button('cancel').disabled).toBe(true);

    type('firstName', 'Countess');
    fireEvent.click(button('save'));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ firstName: 'Countess' }));
  });

  it('is clean on the profile as it was stored, other changes included', async () => {
    const { onSubmit } = openCard();
    onSubmit.mockResolvedValueOnce({ ...SAVED, firstName: 'Augusta', lastName: 'Lovelace' });
    type('firstName', '  Augusta ');
    fireEvent.click(button('save'));

    await waitFor(() => expect(field('lastName').value).toBe('Lovelace'));
    expect(onSubmit).toHaveBeenCalledWith({ firstName: 'Augusta' });
    expect(field('firstName').value).toBe('Augusta');
    expect(button('save').disabled).toBe(true);
  });

  it('keeps the edit when the save fails', async () => {
    const { onSubmit } = openCard();
    onSubmit.mockRejectedValueOnce(new Error('offline'));
    type('firstName', 'Augusta');
    fireEvent.click(button('save'));

    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    await waitFor(() => expect(button('save').disabled).toBe(false));
    expect(field('firstName').value).toBe('Augusta');
  });

  it('refuses a name made of spaces', async () => {
    const { onSubmit } = openCard();
    type('firstName', '   ');
    fireEvent.click(button('save'));

    await waitFor(() => expect(field('firstName').getAttribute('aria-invalid')).toBe('true'));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  // As an account signed up under one word has it: requiring one would lock its owner's card.
  it('saves with no last name', async () => {
    const { onSubmit } = openCard();
    type('lastName', '   ');
    fireEvent.click(button('save'));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ lastName: '' }));
  });
});
