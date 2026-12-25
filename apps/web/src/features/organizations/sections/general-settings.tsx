import { Alert, AlertDescription, toast } from '@flama/design-system-web';
import type { OrganizationEntity } from '@flama/frontend-consumer';
import { useOrganizations, useUpdateOrganization } from '@flama/frontend-consumer/organizations';
import { changedFields, LoadFailed, SectionHead, useErrorMessage } from '@flama/frontend-web';
import { useTranslation } from 'react-i18next';
import { OrganizationForm } from '@/features/organizations/forms/organization-form';
import type { OrganizationFormDto } from '@/features/organizations/lib/organization-form';

const toFormValues = (organization?: OrganizationEntity): OrganizationFormDto => ({
  name: organization?.name ?? '',
  logo: organization?.logo ?? '',
});

/** The settings pane that renames the workspace and changes its mark. */
export function GeneralSettingsSection() {
  const { t } = useTranslation();
  const resolveError = useErrorMessage();
  const organizations = useOrganizations();
  const organization = organizations.data?.[0];
  const update = useUpdateOrganization();

  const saved = toFormValues(organization);

  const onSubmit = async (values: OrganizationFormDto) => {
    if (!organization) return saved;

    // An empty changed logo means "remove the mark", which the API spells `null`.
    const { logo, ...name } = changedFields(saved, values);
    const changes = { ...name, ...(logo === undefined ? {} : { logo: logo || null }) };
    const stored =
      Object.keys(changes).length > 0
        ? await update.mutateAsync({ id: organization.id, changes })
        : organization;

    // Success is a toast and only a toast: an inline "saved" beside it said the
    // same thing twice.
    toast.success(t('settings.general.saveSuccess'));
    return toFormValues(stored);
  };

  return (
    <>
      <SectionHead title={t('settings.general.title')} sub={t('settings.general.description')} />

      {organizations.error && (
        <LoadFailed
          className="mb-4"
          error={organizations.error}
          isRetrying={organizations.isFetching}
          onRetry={() => void organizations.refetch()}
        />
      )}

      {update.error && (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription>{resolveError(update.error).message}</AlertDescription>
        </Alert>
      )}

      <OrganizationForm
        // What is typed belongs to one organization, never to the next one.
        key={organization?.id}
        values={saved}
        disabled={organizations.isLoading || !organization}
        isPending={update.isPending}
        // A failure belongs to the values that produced it; clear it as soon
        // as the user edits again. Wired to change handlers, not to the form's
        // values, so the cache-driven reset after a save is not an edit.
        onChange={() => update.reset()}
        onSubmit={onSubmit}
      />
    </>
  );
}
