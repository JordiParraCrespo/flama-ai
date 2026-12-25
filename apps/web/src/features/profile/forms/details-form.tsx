import { Button, FieldError, Input } from '@flama/design-system-web';
import type { ProfileEntity } from '@flama/frontend-consumer';
import {
  CardFoot,
  changedFields,
  DROP_TYPED,
  FieldRow,
  KEEP_TYPED,
  SectionCard,
  useZodResolver,
} from '@flama/frontend-web';
import { updateProfileSchema } from '@flama/shared/schemas/profile';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';

/**
 * The card checks every field at once, so the shared PATCH schema's
 * optionality is not what this form validates against — and its `phone` and
 * `jobTitle` reject the empty string a cleared input produces, because in a
 * PATCH "leave it alone" is `undefined` and "clear it" is `null`. The two
 * optional fields are therefore plain bounded strings here — same bounds as
 * `updateProfileSchema`, without its `min(1)` — and the submit handler maps a
 * blank one back to `null`.
 */
const detailsFormSchema = updateProfileSchema.required({ firstName: true, lastName: true }).extend({
  phone: z.string().trim().max(32),
  jobTitle: z.string().trim().max(120),
});

export type DetailsFormValues = z.infer<typeof detailsFormSchema>;

export function toDetailsFormValues(profile: ProfileEntity): DetailsFormValues {
  return {
    firstName: profile.firstName,
    lastName: profile.lastName,
    phone: profile.phone ?? '',
    jobTitle: profile.jobTitle ?? '',
  };
}

/**
 * `values` is the saved profile: a refetch updates the fields nobody is editing
 * and leaves what was typed, and Save sends only what differs from it, so
 * neither side undoes the other's edit.
 */
export function DetailsForm({
  values,
  email,
  isPending,
  onSubmit,
}: {
  values: DetailsFormValues;
  /** Shown read-only: the address is the account's identity. */
  email: string;
  isPending: boolean;
  /** Resolves with the profile as it was stored; rejects when the request fails. */
  onSubmit: (changes: Partial<DetailsFormValues>) => Promise<DetailsFormValues>;
}) {
  const { t } = useTranslation();

  const {
    control,
    handleSubmit,
    reset,
    formState: { errors, isDirty },
  } = useForm<DetailsFormValues>({
    resolver: useZodResolver(detailsFormSchema),
    values,
    resetOptions: KEEP_TYPED,
  });

  const submit = handleSubmit(async (next) => {
    const changes = changedFields(values, next);
    try {
      // Only space around a value, or what another device already saved, is
      // nothing to send.
      const stored = Object.keys(changes).length > 0 ? await onSubmit(changes) : values;
      reset(stored, DROP_TYPED);
    } catch {
      // The section shows the failure; the edits stay for another attempt.
    }
  });

  return (
    <form onSubmit={submit} noValidate>
      <SectionCard>
        <FieldRow label={t('profile.details.firstName')}>
          <Controller
            control={control}
            name="firstName"
            render={({ field }) => (
              <Input
                {...field}
                id="profile-first-name"
                aria-label={t('profile.details.firstName')}
                autoComplete="given-name"
                aria-invalid={Boolean(errors.firstName)}
                disabled={isPending}
              />
            )}
          />
          <FieldError errors={[errors.firstName]} />
        </FieldRow>

        <FieldRow label={t('profile.details.lastName')}>
          <Controller
            control={control}
            name="lastName"
            render={({ field }) => (
              <Input
                {...field}
                id="profile-last-name"
                aria-label={t('profile.details.lastName')}
                autoComplete="family-name"
                aria-invalid={Boolean(errors.lastName)}
                disabled={isPending}
              />
            )}
          />
          <FieldError errors={[errors.lastName]} />
        </FieldRow>

        <FieldRow label={t('profile.details.email')} hint={t('profile.details.emailDescription')}>
          <Input
            id="profile-email"
            type="email"
            aria-label={t('profile.details.email')}
            value={email}
            readOnly
            className="bg-surface-sunken text-ink-600"
          />
          <p className="mt-1.5 text-xs text-ink-400">{t('profile.details.emailHint')}</p>
        </FieldRow>

        <FieldRow label={t('profile.details.phone')}>
          <Controller
            control={control}
            name="phone"
            render={({ field }) => (
              <Input
                {...field}
                id="profile-phone"
                type="tel"
                aria-label={t('profile.details.phone')}
                autoComplete="tel"
                aria-invalid={Boolean(errors.phone)}
                disabled={isPending}
              />
            )}
          />
          <FieldError errors={[errors.phone]} />
        </FieldRow>

        <FieldRow
          label={t('profile.details.jobTitle')}
          hint={t('profile.details.jobTitleDescription')}
        >
          <Controller
            control={control}
            name="jobTitle"
            render={({ field }) => (
              <Input
                {...field}
                id="profile-job-title"
                aria-label={t('profile.details.jobTitle')}
                autoComplete="organization-title"
                aria-invalid={Boolean(errors.jobTitle)}
                disabled={isPending}
              />
            )}
          />
          <FieldError errors={[errors.jobTitle]} />
        </FieldRow>

        <CardFoot>
          <Button
            type="button"
            variant="ghost"
            size="lg"
            disabled={!isDirty || isPending}
            onClick={() => reset(values, DROP_TYPED)}
          >
            {t('profile.details.cancel')}
          </Button>
          <Button type="submit" size="lg" disabled={!isDirty || isPending}>
            {t('profile.details.save')}
          </Button>
        </CardFoot>
      </SectionCard>
    </form>
  );
}
