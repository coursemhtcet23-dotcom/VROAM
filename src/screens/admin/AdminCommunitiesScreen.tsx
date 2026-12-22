import { useCallback, useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';

import {
  AppBar,
  AppText,
  Button,
  ChoiceChip,
  ChoiceChipGroup,
  Screen,
  StatusPill,
} from '../../components';
import {
  communityTypeOption,
  type AdminCommunity,
  type CommunityStatus,
  type NameCursor,
} from '../../features/admin/admin';
import { useAdminRepository } from '../../features/admin/AdminProvider';
import { formatMemberCount } from '../../features/communities/communityCopy';
import { usePagedList } from '../../features/rides/usePagedList';
import type { RootStackScreenProps } from '../../navigation/types';
import { colors, spacing } from '../../theme';
import { PagedListView } from './PagedListView';

/** Communities of either status with member and pending counts (admins only). */
export function AdminCommunitiesScreen({ navigation }: RootStackScreenProps<'AdminCommunities'>) {
  const [status, setStatus] = useState<CommunityStatus>('active');
  return (
    <Screen
      testID="admin-communities-screen"
      header={<AppBar title="Communities" onBack={navigation.goBack} />}
    >
      <Button label="New community" onPress={() => navigation.navigate('AdminCommunityForm')} />
      <ChoiceChipGroup label="Community status">
        <ChoiceChip
          label="Active"
          selected={status === 'active'}
          onPress={() => setStatus('active')}
        />
        <ChoiceChip
          label="Archived"
          selected={status === 'archived'}
          onPress={() => setStatus('archived')}
        />
      </ChoiceChipGroup>
      <CommunityList
        key={status}
        status={status}
        onOpen={(community) => navigation.navigate('AdminCommunityForm', { community })}
      />
    </Screen>
  );
}

function CommunityList({
  status,
  onOpen,
}: {
  status: CommunityStatus;
  onOpen: (community: AdminCommunity) => void;
}) {
  const repository = useAdminRepository();
  const load = useCallback(
    (cursor: NameCursor | null) => repository.listCommunities(status, cursor),
    [repository, status],
  );
  const { state, retry, loadMore } = usePagedList(load);

  return (
    <PagedListView
      state={state}
      retry={retry}
      loadMore={loadMore}
      loadingLabel="Loading communities…"
      errorTitle="Communities didn’t load"
      emptyTitle={status === 'active' ? 'No communities yet' : 'No archived communities'}
      emptyDescription={
        status === 'active'
          ? 'Create the first community with “New community”.'
          : 'Archived communities are kept here with their history.'
      }
      keyOf={(c) => c.id}
      testID={`admin-communities-${status}`}
      renderItem={(community) => {
        const details = [
          communityTypeOption(community.type),
          community.accessType === 'open' ? 'Open' : 'Restricted',
          formatMemberCount(community.activeMemberCount),
        ];
        return (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${community.name}. ${details.join(', ')}${
              community.pendingRequestCount ? `, ${community.pendingRequestCount} pending` : ''
            }`}
            onPress={() => onOpen(community)}
            style={({ pressed }) => [styles.row, pressed && styles.pressed]}
            testID={`admin-community-${community.id}`}
          >
            <AppText variant="subtitleStrong">{community.name}</AppText>
            <AppText variant="caption" color="secondary">
              {details.join(' · ')}
            </AppText>
            {community.pendingRequestCount > 0 ? (
              <StatusPill label={`${community.pendingRequestCount} pending`} />
            ) : null}
          </Pressable>
        );
      }}
    />
  );
}

const styles = StyleSheet.create({
  row: { gap: spacing.sm, paddingVertical: spacing.xl, minHeight: 44, alignItems: 'flex-start' },
  pressed: { backgroundColor: colors.surfaceMuted },
});
