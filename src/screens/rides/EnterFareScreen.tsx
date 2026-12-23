import { useId, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import {
  AppBar,
  AppText,
  Avatar,
  Button,
  Divider,
  ErrorState,
  FormSkeleton,
  InfoPanel,
  Screen,
  SkeletonArea,
} from '../../components';
import {
  canEnterFare,
  fareInputMessages,
  isFareEntered,
  parseFareInput,
} from '../../features/rides/fares';
import { rideReference } from '../../features/rides/rideSummary';
import { useRideFare } from '../../features/rides/useRideFare';
import type { RootStackScreenProps } from '../../navigation/types';
import { colors, radius, sizes, spacing, typography } from '../../theme';

/**
 * Actual fare entry, step 1 of 2 (Figma 2:54). The creator paid the driver in full and types
 * what they paid; the amount is parsed to whole paise and the next step shows the database's
 * exact split of it before anything is stored.
 */
export function EnterFareScreen({ navigation, route }: RootStackScreenProps<'EnterFare'>) {
  const { rideId } = route.params;
  const { state, reload } = useRideFare(rideId, null);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const messageId = useId();

  const ride = state.status === 'ready' && state.ride.ok ? state.ride.data : null;
  const creator = ride?.viewerRole === 'creator';
  const ready = ride !== null && creator && canEnterFare(ride.status);

  const next = () => {
    const parsed = parseFareInput(text);
    if (!parsed.ok) {
      setError(fareInputMessages[parsed.reason]);
      return;
    }
    setError(null);
    navigation.navigate('FareSplit', { rideId, farePaise: parsed.paise });
  };

  return (
    <Screen
      testID="enter-fare-screen"
      header={
        <AppBar
          title={rideReference(rideId)}
          subtitle="After the ride · Step 1 of 2"
          onBack={navigation.goBack}
        />
      }
      footer={ready ? <Button label="Next: Review fare split" onPress={next} /> : undefined}
    >
      {state.status === 'loading' ? (
        <SkeletonArea label="Loading ride…" testID="enter-fare-loading">
          <FormSkeleton />
        </SkeletonArea>
      ) : !state.ride.ok ? (
        <ErrorState
          status="Couldn’t load"
          title="The ride didn’t load"
          description={state.ride.error.message}
          onRetry={reload}
        />
      ) : !ready || !ride ? (
        <NotReady
          entered={ride !== null && isFareEntered(ride.status)}
          creator={creator}
          onViewSplit={() => navigation.replace('FareSplit', { rideId })}
        />
      ) : (
        <>
          <AppText variant="section" accessibilityRole="header">
            Enter what you paid the driver
          </AppText>
          <View style={styles.payer} accessible>
            <Avatar
              size={sizes.selectionAvatar}
              name={ride.creatorName}
              source={ride.creatorPhotoUrl ? { uri: ride.creatorPhotoUrl } : undefined}
            />
            <View style={styles.payerText}>
              <AppText variant="subtitleStrong" color="brand">
                {ride.creatorName} (You)
              </AppText>
              <AppText variant="caption" color="secondary">
                Ride creator · pays the driver in full
              </AppText>
            </View>
          </View>
          <Divider />
          <View style={styles.field}>
            <AppText variant="subtitle" color="secondary" nativeID={`${messageId}-label`}>
              Actual total cab fare paid
            </AppText>
            <View style={[styles.amountBox, error ? styles.amountInvalid : null]}>
              <AppText style={styles.amountText} accessibilityElementsHidden>
                ₹
              </AppText>
              <TextInput
                testID="fare-amount-input"
                value={text}
                onChangeText={(value) => {
                  setText(value);
                  if (error) setError(null);
                }}
                onSubmitEditing={next}
                keyboardType="decimal-pad"
                inputMode="decimal"
                returnKeyType="next"
                placeholder="0"
                placeholderTextColor={colors.textSecondary}
                maxLength={14}
                maxFontSizeMultiplier={sizes.maxControlFontScale}
                accessibilityLabel="Actual total cab fare paid, in rupees"
                accessibilityHint={error ? `Error: ${error}` : undefined}
                aria-invalid={Boolean(error)}
                style={[styles.amountText, styles.amountInput]}
              />
            </View>
            {error ? (
              <AppText variant="caption" color="danger" accessibilityLiveRegion="polite">
                {error}
              </AppText>
            ) : null}
          </View>
          <AppText variant="caption" color="secondary">
            Pay the driver in full before entering the amount. Riders reimburse you for their
            shares.
          </AppText>
        </>
      )}
    </Screen>
  );
}

function NotReady({
  entered,
  creator,
  onViewSplit,
}: {
  entered: boolean;
  creator: boolean;
  onViewSplit: () => void;
}) {
  if (entered) {
    return (
      <View style={styles.notReady}>
        <InfoPanel
          testID="fare-already-entered"
          title="Fare already entered"
          message="The fare for this ride has been confirmed and can’t be changed."
        />
        <Button label="View fare split" variant="secondary" onPress={onViewSplit} />
      </View>
    );
  }
  return (
    <InfoPanel
      testID="fare-not-ready"
      tone="danger"
      title={creator ? 'Start the ride first' : 'Only the creator enters the fare'}
      message={
        creator
          ? 'You can enter the fare once the ride has started. A cancelled ride has no fare.'
          : 'The ride’s creator pays the driver and enters the fare.'
      }
    />
  );
}

const styles = StyleSheet.create({
  payer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    padding: spacing.lg,
    borderRadius: radius.md,
    backgroundColor: colors.primarySoft,
  },
  payerText: { flex: 1, gap: spacing.xxs },
  field: { gap: spacing.md },
  amountBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minHeight: 60,
    paddingHorizontal: spacing.xxl,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  amountInvalid: { borderColor: colors.danger },
  amountText: { ...typography.title, color: colors.textPrimary },
  amountInput: { flex: 1, paddingVertical: spacing.md },
  notReady: { gap: spacing.lg },
});
