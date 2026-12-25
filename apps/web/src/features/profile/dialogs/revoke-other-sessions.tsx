import { useRevokeOtherProfileSessions } from '@flama/frontend-consumer/react';
import { ConfirmDialog } from '@flama/frontend-web';
import { useTranslation } from 'react-i18next';

/** Asks before signing every other device out at once, and owns that revoke. */
export function RevokeOtherSessionsDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const revokeOthers = useRevokeOtherProfileSessions();

  return (
    <ConfirmDialog
      title={t('profile.sessions.revokeOthersTitle')}
      description={t('profile.sessions.revokeOthersDescription')}
      confirmLabel={t('profile.sessions.signOutAll')}
      pending={revokeOthers.isPending}
      error={revokeOthers.error}
      onClose={onClose}
      // On the call, not the hook: a late answer must not close a dialog opened since.
      onConfirm={() => revokeOthers.mutate(undefined, { onSuccess: onClose })}
    />
  );
}
