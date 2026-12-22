import { StyleSheet, Switch, View } from 'react-native';

import { AppBar, AppText, Button, InfoPanel, LoadingState, Screen } from '../../components';
import { usePush } from '../../features/push/PushProvider';
import type { RootStackScreenProps } from '../../navigation/types';
import { colors, spacing } from '../../theme';

/**
 * Profile → Push notifications (VROAM-16; no Figma frame, built from existing components).
 * Turns push on or off for this phone only. When Android has blocked VROAM's notifications,
 * only the phone's settings can change that, so the screen links there. Every update still
 * appears under the Home bell either way.
 */
export function PushNotificationsScreen({ navigation }: RootStackScreenProps<'PushNotifications'>) {
  const { state, turnOn, turnOff, openSettings } = usePush();
  const { permission, enabled, busy, error } = state;
  const on = permission === 'granted' && enabled === true;
  const settingUp = permission === 'granted' && enabled === null && error === null;

  const toggle = (value: boolean) => void (value ? turnOn() : turnOff());

  return (
    <Screen
      testID="push-notifications-screen"
      header={<AppBar title="Push notifications" onBack={navigation.goBack} />}
    >
      {permission === null ? (
        <LoadingState label="Checking notification settings…" />
      ) : (
        <View style={styles.body}>
          <View style={styles.row}>
            <View style={styles.rowText}>
              <AppText variant="subtitleStrong">Ride updates on this phone</AppText>
              <AppText variant="subtitle" color="secondary">
                Join requests, ride changes, fares and payments, with sound and a banner.
              </AppText>
            </View>
            <Switch
              testID="push-switch"
              accessibilityLabel="Ride updates on this phone"
              value={on}
              onValueChange={toggle}
              disabled={busy || permission === 'blocked' || settingUp}
              trackColor={{ false: colors.border, true: colors.primary }}
              thumbColor={colors.surface}
            />
          </View>

          {permission === 'blocked' ? (
            <View style={styles.blocked}>
              <InfoPanel
                testID="push-blocked"
                tone="danger"
                title="Notifications are blocked"
                message="Android is blocking notifications from VROAM. Allow them in your phone’s settings, then come back here."
              />
              <Button
                label="Open phone settings"
                variant="secondary"
                onPress={() => void openSettings()}
                testID="push-open-settings"
              />
            </View>
          ) : null}

          {settingUp ? <LoadingState label="Setting up push notifications…" /> : null}

          {error ? (
            <View style={styles.blocked}>
              <InfoPanel
                testID="push-error"
                tone="danger"
                title="Couldn’t update"
                message={error}
                live
              />
              {permission === 'granted' && enabled === null ? (
                <Button label="Try again" variant="secondary" onPress={() => void turnOn()} />
              ) : null}
            </View>
          ) : null}

          <AppText variant="subtitle" color="secondary">
            This setting is for this phone only. Every update still appears under the bell on Home,
            whether push is on or off.
          </AppText>
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { gap: spacing.xl },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg, minHeight: 56 },
  rowText: { flex: 1, gap: 2 },
  blocked: { gap: spacing.md },
});
