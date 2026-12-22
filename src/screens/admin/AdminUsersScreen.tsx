import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  AppBar,
  AppText,
  Avatar,
  Button,
  ChoiceChip,
  ChoiceChipGroup,
  InfoPanel,
  Screen,
  SearchField,
  StatusPill,
} from '../../components';
import {
  accountStatusCopy,
  staffRoleLabel,
  userStatusActionLabel,
  userStatusTransitions,
  type AccountStatus,
  type AdminUser,
  type NameCursor,
} from '../../features/admin/admin';
import type { AdminError, UserQuery } from '../../features/admin/adminRepository';
import { useAdminRepository } from '../../features/admin/AdminProvider';
import { usePagedList } from '../../features/rides/usePagedList';
import type { RootStackScreenProps } from '../../navigation/types';
import { sizes, spacing } from '../../theme';
import { PagedListView } from './PagedListView';
import { ReasonPrompt } from './ReasonPrompt';

const statusFilters: readonly { label: string; status: AccountStatus | null }[] = [
  { label: 'All', status: null },
  { label: 'Active', status: 'active' },
  { label: 'Suspended', status: 'suspended' },
  { label: 'Blocked', status: 'blocked' },
];

const statusEffect: Record<AccountStatus, string> = {
  active: 'They can post rides, request seats and join communities again.',
  suspended:
    'They can’t post rides, request seats or join communities. Rides they’re on and their payments keep working. Nothing is deleted.',
  blocked:
    'Like a suspension, for serious cases. Rides they’re on and their payments keep working. Nothing is deleted.',
};

/**
 * Users by name with their account status (admins only). Suspending or blocking stops new
 * activity but keeps rides, payments and history. Staff accounts are managed by the operator.
 */
export function AdminUsersScreen({ navigation }: RootStackScreenProps<'AdminUsers'>) {
  const [text, setText] = useState('');
  const [query, setQuery] = useState<UserQuery>({ text: '', status: null });

  return (
    <Screen
      testID="admin-users-screen"
      header={<AppBar title="Users" onBack={navigation.goBack} />}
    >
      <SearchField
        label="Search users by name"
        value={text}
        onChangeText={setText}
        returnKeyType="search"
        onSubmitEditing={() => setQuery((q) => ({ ...q, text }))}
      />
      <Button
        label="Search"
        variant="secondary"
        onPress={() => setQuery((q) => ({ ...q, text }))}
      />
      <ChoiceChipGroup label="Account status">
        {statusFilters.map((f) => (
          <ChoiceChip
            key={f.label}
            label={f.label}
            selected={query.status === f.status}
            onPress={() => setQuery((q) => ({ ...q, status: f.status }))}
          />
        ))}
      </ChoiceChipGroup>
      <UserList key={`${query.status ?? 'all'}|${query.text.trim()}`} query={query} />
    </Screen>
  );
}

function UserList({ query }: { query: UserQuery }) {
  const repository = useAdminRepository();
  const load = useCallback(
    (cursor: NameCursor | null) => repository.listUsers(query, cursor),
    [repository, query],
  );
  const { state, retry, loadMore, update } = usePagedList(load);
  const [changing, setChanging] = useState<{ userId: string; to: AccountStatus } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AdminError | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const change = async (user: AdminUser, to: AccountStatus, reason: string) => {
    setBusy(true);
    const result = await repository.setUserStatus(user.userId, to, reason);
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setChanging(null);
    update((items) =>
      items.map((u) => (u.userId === user.userId ? { ...u, accountStatus: result.data } : u)),
    );
    setDone(`${user.displayName} is now ${accountStatusCopy[result.data].label.toLowerCase()}.`);
  };

  return (
    <>
      {done ? <InfoPanel tone="success" live title="Saved" message={done} /> : null}
      <PagedListView
        state={state}
        retry={retry}
        loadMore={loadMore}
        loadingLabel="Loading users…"
        errorTitle="Users didn’t load"
        emptyTitle="No users found"
        emptyDescription="Try a different name or status."
        keyOf={(u) => u.userId}
        testID="admin-users-list"
        renderItem={(user) => {
          const active = changing?.userId === user.userId ? changing : null;
          const copy = accountStatusCopy[user.accountStatus];
          return (
            <View style={styles.row} testID={`admin-user-${user.userId}`}>
              <View style={styles.identity}>
                <Avatar
                  size={sizes.selectionAvatar}
                  source={user.profilePhotoUrl ? { uri: user.profilePhotoUrl } : undefined}
                  name={user.displayName}
                />
                <View style={styles.grow}>
                  <AppText variant="subtitleStrong">{user.displayName}</AppText>
                  <AppText variant="caption" color="secondary">
                    {`Joined ${user.createdAt.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}`}
                  </AppText>
                </View>
              </View>
              <View style={styles.pills}>
                <StatusPill label={copy.label} tone={copy.tone} />
                {user.staffRole ? <StatusPill label={staffRoleLabel[user.staffRole]} /> : null}
              </View>
              {user.staffRole ? (
                <AppText variant="micro" color="secondary">
                  Staff accounts are managed by the operator.
                </AppText>
              ) : active ? (
                <ReasonPrompt
                  title={`${userStatusActionLabel[active.to]} ${user.displayName}?`}
                  message={statusEffect[active.to]}
                  confirmLabel={userStatusActionLabel[active.to]}
                  confirmVariant={active.to === 'active' ? 'success' : 'destructive'}
                  busy={busy}
                  error={error?.message ?? null}
                  onConfirm={(reason) => void change(user, active.to, reason)}
                  onCancel={() => setChanging(null)}
                />
              ) : (
                <View style={styles.actions}>
                  {userStatusTransitions(user.accountStatus).map((to) => (
                    <Button
                      key={to}
                      label={userStatusActionLabel[to]}
                      variant="secondary"
                      onPress={() => {
                        setChanging({ userId: user.userId, to });
                        setError(null);
                        setDone(null);
                      }}
                    />
                  ))}
                </View>
              )}
            </View>
          );
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  row: { gap: spacing.lg, paddingVertical: spacing.xl },
  identity: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  grow: { flex: 1 },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
});
