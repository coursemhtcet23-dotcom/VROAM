import { StyleSheet, View } from 'react-native';

import { AppText, Button } from '../../components';
import { usePush } from '../../features/push/PushProvider';
import { colors, radius, spacing } from '../../theme';

/**
 * One-time Home card (VROAM-16; no Figma frame, built from the brand InfoPanel style). It
 * explains the benefit before Android's permission prompt, so the prompt never appears on
 * first launch or during setup. Either answer hides it for good on this phone; push can
 * still be turned on later from Profile → Push notifications.
 */
export function PushPromptCard() {
  const { promptVisible, dismissPrompt, turnOn, state } = usePush();
  if (!promptVisible) return null;

  const allow = async () => {
    await turnOn();
    dismissPrompt();
  };

  return (
    <View style={styles.card} testID="push-prompt-card">
      <AppText variant="subtitleStrong" color="brand" accessibilityRole="header">
        Get ride updates on this phone
      </AppText>
      <AppText variant="subtitle">
        Know straight away when someone requests a seat, your request is accepted, the fare is split
        or a payment needs you. You can change this any time in Profile.
      </AppText>
      <View style={styles.actions}>
        <Button
          label="Not now"
          variant="secondary"
          onPress={dismissPrompt}
          disabled={state.busy}
          style={styles.action}
          testID="push-prompt-not-now"
        />
        <Button
          label="Turn on"
          onPress={() => void allow()}
          loading={state.busy}
          style={styles.action}
          testID="push-prompt-turn-on"
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.primarySoft,
    borderRadius: radius.md,
    paddingVertical: spacing.xl,
    paddingHorizontal: 14,
    gap: spacing.md,
  },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  action: { flexGrow: 1, flexBasis: 120 },
});
