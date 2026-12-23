import { act, render, screen, userEvent } from '@testing-library/react-native';

import { community, fakeCommunitiesRepository } from '../../../../jest/communityFixtures';
import type { CommunitiesRepository } from '../../../features/communities/communitiesRepository';
import { CommunitiesRepositoryProvider } from '../../../features/communities/CommunitiesProvider';
import { CommunitiesScreen } from '../CommunitiesScreen';

const renderScreen = async (
  repository: jest.Mocked<CommunitiesRepository>,
  mode: 'onboarding' | 'manage' = 'manage',
) => {
  const onContinue = jest.fn();
  await render(
    <CommunitiesRepositoryProvider repository={repository}>
      <CommunitiesScreen mode={mode} onBack={jest.fn()} onContinue={onContinue} />
    </CommunitiesRepositoryProvider>,
  );
  return { onContinue };
};

const page = (
  communities: ReturnType<typeof community>[],
  nextCursor = null as null | {
    name: string;
    id: string;
  },
) => ({ ok: true as const, data: { communities, nextCursor } });

describe('CommunitiesScreen', () => {
  it('shows a loading state until communities arrive', async () => {
    let resolve: (value: ReturnType<typeof page>) => void = () => undefined;
    const repo = fakeCommunitiesRepository({
      listCommunities: jest.fn().mockReturnValue(new Promise((r) => (resolve = r))),
    });
    await renderScreen(repo);

    expect(screen.getByLabelText('Loading communities…')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Join selected' })).toBeDisabled();
    expect(
      await screen.findByTestId('communities-loading-shapes', { includeHiddenElements: true }),
    ).toBeTruthy();
    // Placeholders offer nothing to tick.
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    await act(async () => resolve(page([community({ name: 'Western Line' })])));
    expect(await screen.findByRole('checkbox', { name: /^Western Line/ })).toBeOnTheScreen();
    expect(
      screen.queryByTestId('communities-loading-shapes', { includeHiddenElements: true }),
    ).toBeNull();
  });

  it('shows a network failure with retry', async () => {
    const user = userEvent.setup();
    const repo = fakeCommunitiesRepository({
      listCommunities: jest
        .fn()
        .mockResolvedValueOnce({
          ok: false,
          error: { kind: 'offline', message: 'You seem to be offline.' },
        })
        .mockResolvedValue(page([community({ name: 'Western Line' })])),
    });
    await renderScreen(repo);

    expect(await screen.findByText('You seem to be offline.')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('checkbox', { name: /^Western Line/ })).toBeOnTheScreen();
  });

  it('shows an empty state when no communities exist', async () => {
    await renderScreen(fakeCommunitiesRepository());
    expect(await screen.findByText('No communities yet')).toBeOnTheScreen();
  });

  it('shows each membership state and only offers checkboxes for joinable rows', async () => {
    const repo = fakeCommunitiesRepository({
      listCommunities: jest
        .fn()
        .mockResolvedValue(
          page([
            community({ id: '1', name: 'Active One', membershipStatus: 'active' }),
            community({ id: '2', name: 'Pending One', membershipStatus: 'pending' }),
            community({ id: '3', name: 'Rejected One', membershipStatus: 'rejected' }),
            community({ id: '4', name: 'Removed One', membershipStatus: 'removed' }),
            community({ id: '5', name: 'Left One', membershipStatus: 'left' }),
            community({ id: '6', name: 'New One' }),
          ]),
        ),
    });
    await renderScreen(repo);

    expect(await screen.findByRole('button', { name: /^Active One.*Joined$/ })).toBeOnTheScreen();
    expect(screen.getByLabelText(/^Pending One.*Pending approval$/)).toBeOnTheScreen();
    expect(screen.getByLabelText(/^Rejected One.*Not approved$/)).toBeOnTheScreen();
    expect(screen.getByLabelText(/^Removed One.*Removed$/)).toBeOnTheScreen();
    expect(screen.getAllByRole('checkbox').map((c) => c.props.accessibilityLabel)).toEqual([
      expect.stringMatching(/^Left One/),
      expect.stringMatching(/^New One/),
    ]);
  });

  it('loads further pages with the cursor', async () => {
    const user = userEvent.setup();
    const repo = fakeCommunitiesRepository({
      listCommunities: jest
        .fn()
        .mockResolvedValueOnce(
          page([community({ id: '1', name: 'Alpha' })], { name: 'Alpha', id: '1' }),
        )
        .mockResolvedValueOnce(page([community({ id: '2', name: 'Beta' })])),
    });
    await renderScreen(repo);

    await user.press(await screen.findByRole('button', { name: 'Show more communities' }));
    expect(repo.listCommunities).toHaveBeenLastCalledWith({ name: 'Alpha', id: '1' });
    expect(await screen.findByRole('checkbox', { name: /^Beta/ })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Show more communities' })).toBeNull();
  });

  it('reports a rejected request, shows the rejected state, and stays in onboarding', async () => {
    const user = userEvent.setup();
    const repo = fakeCommunitiesRepository({
      listCommunities: jest
        .fn()
        .mockResolvedValue(
          page([
            community({ id: 'o', name: 'Open Group' }),
            community({ id: 'r', name: 'NMIMS', accessType: 'restricted' }),
          ]),
        ),
      join: jest.fn().mockImplementation((id: string) =>
        Promise.resolve(
          id === 'r'
            ? {
                ok: false,
                error: {
                  kind: 'rejected',
                  message: 'Your request to join this community wasn’t approved.',
                },
              }
            : { ok: true, data: 'active' },
        ),
      ),
    });
    const { onContinue } = await renderScreen(repo, 'onboarding');

    await user.press(await screen.findByRole('checkbox', { name: /^Open Group/ }));
    await user.press(screen.getByRole('checkbox', { name: /^NMIMS/ }));
    await user.press(screen.getByRole('button', { name: 'Continue with selected' }));

    expect(onContinue).not.toHaveBeenCalled();
    expect(await screen.findByText('Some communities weren’t joined')).toBeOnTheScreen();
    expect(screen.getByText(/Joined 1 community\./)).toBeOnTheScreen();
    expect(screen.getByLabelText(/^NMIMS.*Not approved$/)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: /^Open Group.*Joined$/ })).toBeOnTheScreen();
  });

  it('summarizes joins and requests in manage mode', async () => {
    const user = userEvent.setup();
    const repo = fakeCommunitiesRepository({
      listCommunities: jest
        .fn()
        .mockResolvedValue(page([community({ id: 'r', name: 'NMIMS', accessType: 'restricted' })])),
      join: jest.fn().mockResolvedValue({ ok: true, data: 'pending' }),
    });
    await renderScreen(repo);

    await user.press(await screen.findByRole('checkbox', { name: /^NMIMS/ }));
    await user.press(screen.getByRole('button', { name: 'Join selected (1)' }));
    expect(await screen.findByText('1 request sent for approval.')).toBeOnTheScreen();
    expect(screen.getByLabelText(/^NMIMS.*Pending approval$/)).toBeOnTheScreen();
  });
});
