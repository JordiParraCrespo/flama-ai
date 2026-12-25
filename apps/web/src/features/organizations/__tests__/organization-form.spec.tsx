import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OrganizationForm } from '@/features/organizations/forms/organization-form';
import type { OrganizationFormDto } from '@/features/organizations/lib/organization-form';

/**
 * The general-settings card follows the saved organization while it is typed
 * in. What breaks this: a refetch resetting every field when one saved value
 * moves, or inputs the form stops reading after a reset, which left Save
 * disabled for the second rename in a row.
 */
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: '3rdParty', init: () => {} },
}));

afterEach(cleanup);

const SAVED: OrganizationFormDto = { name: 'Acme', logo: '' };
const LOGO = 'https://acme.test/logo.png';
const onChange = () => {};

const field = (name: 'name' | 'logoUrl') =>
  screen.getByLabelText<HTMLInputElement>(`settings.general.${name}`);
const rename = (value: string) => fireEvent.change(field('name'), { target: { value } });
const save = () => screen.getByRole<HTMLButtonElement>('button', { name: 'settings.general.save' });

function openCard() {
  const onSubmit = vi.fn(async (values: OrganizationFormDto) => values);
  const card = (values: OrganizationFormDto) => (
    <OrganizationForm
      values={values}
      disabled={false}
      isPending={false}
      onChange={onChange}
      onSubmit={onSubmit}
    />
  );
  const { rerender } = render(card(SAVED));
  return { onSubmit, refresh: (values: OrganizationFormDto) => rerender(card(values)) };
}

describe('OrganizationForm', () => {
  it('keeps the name being typed through a refresh, and takes the new logo', async () => {
    const { onSubmit, refresh } = openCard();
    rename('Acme Labs');
    refresh({ ...SAVED, logo: LOGO });

    expect(field('name').value).toBe('Acme Labs');
    expect(field('logoUrl').value).toBe(LOGO);
    fireEvent.click(save());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ name: 'Acme Labs', logo: LOGO }));
  });

  it('is clean on what was stored, and saves a second rename', async () => {
    const { onSubmit, refresh } = openCard();
    rename('Acme Labs');
    fireEvent.click(save());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    refresh({ ...SAVED, name: 'Acme Labs' });
    await waitFor(() => expect(save().disabled).toBe(true));

    rename('Acme Research');
    await waitFor(() => expect(save().disabled).toBe(false));
    fireEvent.click(save());
    await waitFor(() =>
      expect(onSubmit).toHaveBeenLastCalledWith({ name: 'Acme Research', logo: '' }),
    );
  });
});
