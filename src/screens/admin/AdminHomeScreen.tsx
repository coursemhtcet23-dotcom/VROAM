import { View } from 'react-native';

import {
  AppBar,
  Divider,
  ErrorState,
  InfoPanel,
  ListRow,
  LoadingState,
  Screen,
  StateMessage,
  type IconName,
} from '../../components';
import { staffRoleLabel } from '../../features/admin/admin';
import { useAccountAccess } from '../../features/admin/AdminProvider';
import type { RootStackParamList, RootStackScreenProps } from '../../navigation/types';

type AdminRoute = Extract<
  keyof RootStackParamList,
  | 'AdminMembershipRequests'
  | 'AdminReports'
  | 'AdminCommunities'
  | 'AdminUsers'
  | 'AdminDeletionRequests'
  | 'AdminAuditLog'
>;

const sections: readonly {
  label: string;
  icon: IconName;
  route: AdminRoute;
  adminOnly: boolean;
}[] = [
  {
    label: 'Membership requests',
    icon: 'people-outline',
    route: 'AdminMembershipRequests',
    adminOnly: false,
  },
  { label: 'Reports', icon: 'flag-outline', route: 'AdminReports', adminOnly: false },
  { label: 'Communities', icon: 'business-outline', route: 'AdminCommunities', adminOnly: true },
  { label: 'Users', icon: 'person-outline', route: 'AdminUsers', adminOnly: true },
  {
    label: 'Deletion requests',
    icon: 'trash-outline',
    route: 'AdminDeletionRequests',
    adminOnly: true,
  },
  { label: 'Audit log', icon: 'document-text-outline', route: 'AdminAuditLog', adminOnly: false },
];

/**
 * Admin tools (Task 11), from Profile. Moderators review membership requests and reports;
 * admins also manage communities, account status and account deletion requests (VROAM-14). The menu follows the role the database
 * reports, and every admin function checks that role again.
 */
export function AdminHomeScreen({ navigation }: RootStackScreenProps<'Admin'>) {
  const { state, retry } = useAccountAccess();
  const role = state.status === 'ready' ? state.access.staffRole : null;

  return (
    <Screen
      testID="admin-home-screen"
      header={
        <AppBar
          title="Admin tools"
          subtitle={role ? staffRoleLabel[role] : undefined}
          onBack={navigation.goBack}
        />
      }
    >
      {state.status === 'loading' ? (
        <LoadingState label="Checking your access…" />
      ) : state.status === 'error' ? (
        <ErrorState
          status="Couldn’t load"
          title="Admin tools didn’t load"
          description={state.error.message}
          onRetry={retry}
        />
      ) : !role ? (
        <StateMessage
          testID="admin-not-staff"
          title="Admin tools aren’t available"
          description="Only VROAM staff can use these tools."
        />
      ) : (
        <>
          <InfoPanel
            title="Every change is recorded"
            message="Each action needs a reason. It’s saved in the audit log with your name and the time."
          />
          <View>
            {sections
              .filter((s) => !s.adminOnly || role === 'admin')
              .map((s) => (
                <View key={s.route}>
                  <ListRow
                    label={s.label}
                    icon={s.icon}
                    onPress={() => navigation.navigate(s.route)}
                  />
                  <Divider />
                </View>
              ))}
          </View>
        </>
      )}
    </Screen>
  );
}
