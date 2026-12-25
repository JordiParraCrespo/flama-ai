import { FlamaProvider } from '@flama/frontend-core/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { TOKENS } from '../../di/tokens';
import { fakeKernel } from '../../react/__tests__/fake-kernel';
import {
  organizationsKeys,
  useOrganizations,
  useUpdateOrganization,
} from '../organizations.queries';

const ACME = { id: 'org-1', name: 'Acme', slug: 'acme', logo: null };
const RENAMED = { ...ACME, name: 'Acme Labs' };

describe('useUpdateOrganization', () => {
  it('is not undone by a read that left before the save', async () => {
    // A refetch on focus answers after the rename, with the list as it was:
    // the sidebar and the settings card went back to the old name.
    let answer: (stale: unknown) => void = () => {};
    const organizations = {
      findAll: vi.fn(() => new Promise((resolve) => (answer = resolve))),
      update: vi.fn().mockResolvedValue(RENAMED),
    };
    const app = fakeKernel({ [TOKENS.OrganizationsService]: organizations });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(organizationsKeys.list(), [ACME]);
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <FlamaProvider app={app}>{children}</FlamaProvider>
      </QueryClientProvider>
    );
    renderHook(() => useOrganizations(), { wrapper });
    await waitFor(() => expect(organizations.findAll).toHaveBeenCalled());
    const { result } = renderHook(() => useUpdateOrganization(), { wrapper });

    act(() => result.current.mutate({ id: 'org-1', changes: { name: 'Acme Labs' } }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    await act(async () => answer([ACME]));

    expect(queryClient.getQueryData(organizationsKeys.list())).toEqual([RENAMED]);
  });
});
