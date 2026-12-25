import { Alert, AlertDescription, Button } from '@flama/design-system-web';
import { useErrorMessage } from '@flama/frontend-core/react';
import { useTranslation } from 'react-i18next';

/**
 * A read that failed, with a way to ask again. Drawn where the answer would
 * be, or above the last good one, so a failure never reads as an empty screen.
 */
export function LoadFailed({
  error,
  fallback,
  isRetrying,
  onRetry,
  className,
}: {
  error: Error;
  /** What could not be read, for a failure with no copy of its own. */
  fallback?: string;
  isRetrying: boolean;
  onRetry: () => void;
  className?: string;
}) {
  const { t } = useTranslation();
  const resolveError = useErrorMessage();

  return (
    <Alert variant="destructive" className={className}>
      <AlertDescription>{resolveError(error, fallback).message}</AlertDescription>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        onClick={onRetry}
        disabled={isRetrying}
        className="mt-3.5 w-fit"
      >
        {t('common.retry')}
      </Button>
    </Alert>
  );
}
