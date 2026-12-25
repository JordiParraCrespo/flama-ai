import type { EmailService } from '@flama/backend-email';
import { I18nService } from '@flama/backend-i18n';
import en from '@flama/translations/en/index.json';
import es from '@flama/translations/es/index.json';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';
import type { LocaleResolver } from '../../profile/application/locale.resolver';
import { EmailJobMapper } from '../email-job.mapper';
import { EmailProcessor } from '../infrastructure/email.processor';

function setup() {
  const email = {
    sendPasswordReset: vi.fn(),
    sendEmailVerification: vi.fn(),
    sendWelcome: vi.fn(),
    sendInvitation: vi.fn(),
  };
  const locales = {
    resolveForRecipient: vi.fn().mockResolvedValue({ locale: 'es', timeZone: 'UTC' }),
    resolveForEmailRecipient: vi.fn().mockResolvedValue({ locale: 'en', timeZone: 'UTC' }),
  };
  const i18n = new I18nService({
    bundles: { en, es },
    defaultLocale: 'en',
    defaultTimeZone: 'UTC',
    onMissingKey: () => {},
  });
  const processor = new EmailProcessor(
    email as unknown as EmailService,
    i18n,
    locales as unknown as LocaleResolver,
    new EmailJobMapper(),
  );
  return { email, locales, processor };
}

describe('EmailProcessor', () => {
  it('renders transactional mail in the language the recipient saved', async () => {
    const { email, locales, processor } = setup();

    await processor.process({
      id: 'job-1',
      name: 'password-reset',
      data: { to: 'ana@example.com', userId: 'user-1', url: 'https://example.com/reset' },
    } as Job);

    expect(locales.resolveForRecipient).toHaveBeenCalledWith('user-1');
    expect(email.sendPasswordReset).toHaveBeenCalledWith(
      'ana@example.com',
      expect.objectContaining({ locale: 'es', subject: 'Restablece tu contraseña' }),
    );
  });

  it('resolves an invitation by its address, since the invitee may have no account', async () => {
    const { email, locales, processor } = setup();

    await processor.process({
      id: 'job-2',
      name: 'invitation',
      data: {
        to: 'new@example.com',
        organizationName: 'Acme',
        inviterName: 'Adri',
        role: 'member',
        url: 'https://example.com/invite',
      },
    } as Job);

    expect(locales.resolveForEmailRecipient).toHaveBeenCalledWith('new@example.com');
    expect(locales.resolveForRecipient).not.toHaveBeenCalled();
    expect(email.sendInvitation).toHaveBeenCalledWith(
      'new@example.com',
      expect.objectContaining({ locale: 'en', subject: "You're invited to Acme" }),
    );
  });

  it('fails a job no email has the name of, rather than completing it unsent', async () => {
    const { email, processor } = setup();

    await expect(
      processor.process({ id: 'job-3', name: 'receipt', data: { to: 'ana@example.com' } } as Job),
    ).rejects.toThrow('Unknown email job: receipt');

    for (const send of Object.values(email)) expect(send).not.toHaveBeenCalled();
  });

  it('logs an email it gave up on once, without the address', () => {
    const { processor } = setup();
    const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const failed = (attemptsMade: number) =>
      processor.onFailed({
        id: 'job-4',
        name: 'welcome',
        data: { to: 'ana@example.com' },
        attemptsMade,
        opts: { attempts: 5 },
      } as Job);

    for (const attempt of [1, 2, 3, 4, 5]) failed(attempt);

    expect(error.mock.calls).toEqual([['Email job job-4 (welcome) was not sent after 5 attempts']]);
    error.mockRestore();
  });
});
