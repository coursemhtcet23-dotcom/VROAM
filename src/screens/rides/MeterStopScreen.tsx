import { useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import {
  AppBar,
  AppText,
  Button,
  Checkbox,
  ChoiceChip,
  ChoiceChipGroup,
  ConfirmationSheet,
  ErrorState,
  FormSkeleton,
  InfoPanel,
  Screen,
  SkeletonArea,
} from '../../components';
import { fareInputMessages, formatExactRupees, parseFareInput } from '../../features/rides/fares';
import {
  listNames,
  othersInAuto,
  type MeterAction,
  type MeterPerson,
  type MeterRide,
} from '../../features/rides/meter';
import { newRequestKey } from '../../features/rides/requestKey';
import type { RideError, RideResult } from '../../features/rides/ridesRepository';
import { useRidesRepository } from '../../features/rides/RidesProvider';
import { needsPayment } from '../../features/rides/settlement';
import { useMeterRide } from '../../features/rides/useSettlement';
import type { RootStackScreenProps } from '../../navigation/types';
import { sizes, spacing } from '../../theme';
import { AmountField } from './AmountField';

const copy: Record<MeterAction, { title: string; confirm: string }> = {
  getOff: { title: 'I’m getting off', confirm: 'I’m getting off' },
  others: { title: 'Getting off or in', confirm: 'Save' },
  handOver: { title: 'I’m getting off', confirm: 'I’m getting off' },
  takeOver: { title: 'Pay the driver', confirm: 'I’m paying the driver now' },
  finish: { title: 'End of ride', confirm: 'Review final amount' },
  correct: { title: 'Correct the last amount', confirm: 'Save the new amount' },
};

/** Whether this person can do this now; the database checks the same again. */
function allowed(ride: MeterRide, action: MeterAction): boolean {
  if (ride.rideStatus !== 'in_progress' || ride.me.state !== 'on') return false;
  const collecting = ride.me.isCollector;
  switch (action) {
    case 'getOff':
    case 'takeOver':
      return !collecting;
    case 'handOver':
      return collecting && othersInAuto(ride).length > 0;
    case 'others':
      return collecting && ride.people.some((p) => !p.isMe && p.state !== 'off');
    case 'finish':
      return collecting;
    case 'correct':
      return ride.canCorrect;
  }
}

/**
 * Type the amount on the meter for one thing that happened on an auto paid for as people get
 * off. Nothing is worked out here: the database splits the amount and refuses a change made
 * from an out-of-date screen, which then shows the latest amount and people.
 */
export function MeterStopScreen({ navigation, route }: RootStackScreenProps<'MeterStop'>) {
  const { rideId, action } = route.params;
  const { state, reload, refresh } = useMeterRide(rideId);
  const ride =
    state.status === 'ready' && state.result.ok && state.result.data.flow === 'meter'
      ? state.result.data
      : null;

  if (ride && allowed(ride, action)) {
    return (
      <MeterStopForm
        ride={ride}
        rideId={rideId}
        action={action}
        refresh={refresh}
        navigation={navigation}
      />
    );
  }
  return (
    <Screen
      testID="meter-stop-screen"
      header={<AppBar title={copy[action].title} onBack={navigation.goBack} />}
    >
      {state.status === 'loading' ? (
        <SkeletonArea label="Loading ride…" testID="meter-stop-loading">
          <FormSkeleton />
        </SkeletonArea>
      ) : !state.result.ok ? (
        <ErrorState
          status="Couldn’t load"
          title="The ride didn’t load"
          description={state.result.error.message}
          onRetry={reload}
        />
      ) : (
        <InfoPanel
          testID="meter-stop-unavailable"
          title="Not possible now"
          message="The ride has changed since you opened this. Go back to see where it is now."
        />
      )}
    </Screen>
  );
}

function MeterStopForm({
  ride,
  rideId,
  action,
  refresh,
  navigation,
}: {
  ride: MeterRide;
  rideId: string;
  action: MeterAction;
  refresh: () => Promise<void>;
  navigation: RootStackScreenProps<'MeterStop'>['navigation'];
}) {
  const repository = useRidesRepository();
  const [text, setText] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [error, setError] = useState<RideError | null>(null);
  const [offIds, setOffIds] = useState<string[]>([]);
  const [onIds, setOnIds] = useState<string[]>([]);
  const [nextId, setNextId] = useState<string | null>(
    ride.people.find((p) => p.isProposed)?.memberId ?? null,
  );
  const [agreed, setAgreed] = useState(false);
  const [estimated, setEstimated] = useState(false);
  const [finalPaise, setFinalPaise] = useState<number | null>(null);
  const [undoing, setUndoing] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  // One key per screen: retrying after a lost response never records the same stop twice.
  const [requestKey] = useState(newRequestKey);

  const others = othersInAuto(ride);
  const waiting = ride.people.filter((p) => p.state === 'later');
  // Someone may have got off while this screen was open; only people still in count.
  const off = others.filter((p) => offIds.includes(p.memberId));
  const on = waiting.filter((p) => onIds.includes(p.memberId));
  const staying = others.filter((p) => !offIds.includes(p.memberId));
  const next: MeterPerson | undefined =
    staying.length === 1 ? staying[0] : staying.find((p) => p.memberId === nextId);
  const nextAgreed = staying.length === 1 || Boolean(next?.isProposed && ride.proposalAccepted);
  const minimum = action === 'correct' ? ride.previousPaise : ride.lastPaise;
  const unanswered = ride.dues.filter(
    (d) => d.direction === 'owed_to_you' && d.status === 'payer_reported',
  );

  const run = async (change: () => Promise<RideResult<unknown>>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    const result = await change();
    if (!result.ok) {
      inFlight.current = false;
      setBusy(false);
      setFinalPaise(null);
      setUndoing(false);
      setError(result.error);
      if (result.error.kind === 'rideChanged') void refresh();
      return;
    }
    if (action === 'getOff' || action === 'handOver') {
      // Straight to paying, when there is something to pay and it loaded.
      const after = await repository.getMeterRide(rideId);
      const due =
        after.ok && after.data.flow === 'meter'
          ? after.data.dues.find((d) => d.direction === 'you_owe' && needsPayment(d.status))
          : undefined;
      if (due) {
        navigation.replace('MeterPay', { rideId, dueId: due.id });
        return;
      }
    }
    navigation.goBack();
  };

  const submit = () => {
    const parsed = parseFareInput(text);
    if (!parsed.ok) {
      setFieldError(
        parsed.reason === 'empty' ? 'Enter the amount.' : fareInputMessages[parsed.reason],
      );
      return;
    }
    if (parsed.paise < minimum) {
      setFieldError(`It can’t be less than ${formatExactRupees(minimum)}, the amount before this.`);
      return;
    }
    setFieldError(null);
    const input = { rideId, requestKey, version: ride.version, amountPaise: parsed.paise };
    switch (action) {
      case 'getOff':
        void run(() =>
          repository.recordMeterStop({
            ...input,
            offIds: [ride.me.memberId],
            onIds: [],
            estimated,
          }),
        );
        return;
      case 'others':
        void run(() =>
          repository.recordMeterStop({
            ...input,
            offIds: off.map((p) => p.memberId),
            onIds: on.map((p) => p.memberId),
            estimated,
          }),
        );
        return;
      case 'handOver':
        if (!next) return;
        void run(() =>
          repository.handOverCollector({
            ...input,
            alsoOffIds: off.map((p) => p.memberId),
            nextMemberId: next.memberId,
            agreedInPerson: agreed,
          }),
        );
        return;
      case 'takeOver':
        void run(() => repository.takeOverCollector(input));
        return;
      case 'correct':
        void run(() => repository.correctMeterStop(rideId, ride.version, parsed.paise));
        return;
      case 'finish':
        setFinalPaise(parsed.paise);
    }
  };

  const incomplete =
    (action === 'others' && off.length + on.length === 0) ||
    (action === 'handOver' && (!next || !(nextAgreed || agreed)));
  const toggle = (ids: string[], id: string) =>
    ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];

  return (
    <Screen
      testID="meter-stop-screen"
      header={<AppBar title={copy[action].title} onBack={navigation.goBack} />}
      footer={
        <View style={styles.group}>
          <Button
            label={copy[action].confirm}
            loading={busy}
            disabled={incomplete}
            onPress={submit}
          />
          {action === 'correct' && ride.canUndo ? (
            <Button
              label="This didn’t happen, undo it"
              variant="secondary"
              disabled={busy}
              onPress={() => setUndoing(true)}
            />
          ) : null}
        </View>
      }
    >
      <ConfirmationSheet
        visible={finalPaise !== null}
        title={`Final amount ${formatExactRupees(finalPaise ?? 0)}?`}
        message={
          others.length > 0
            ? `${listNames(others.map((p) => p.name))} will owe you their part. This ends the ride and can’t be changed.`
            : 'This ends the ride and can’t be changed.'
        }
        confirmLabel="Yes, end the ride"
        cancelLabel="Go back"
        busy={busy}
        onConfirm={() =>
          void run(() =>
            repository.finishMeterRide({
              rideId,
              requestKey,
              version: ride.version,
              amountPaise: finalPaise ?? 0,
            }),
          )
        }
        onCancel={() => setFinalPaise(null)}
      />
      <ConfirmationSheet
        visible={undoing}
        title="Undo the last stop?"
        message="Everyone who got off there goes back to being in the auto, and their amount is removed."
        confirmLabel="Undo it"
        confirmVariant="destructive"
        cancelLabel="Go back"
        busy={busy}
        onConfirm={() => void run(() => repository.correctMeterStop(rideId, ride.version, null))}
        onCancel={() => setUndoing(false)}
      />

      <AmountField
        testID="meter-amount-input"
        label={action === 'finish' ? 'Final amount you pay the driver' : 'Amount on the meter'}
        value={text}
        error={fieldError}
        onChangeText={(value) => {
          setText(value);
          if (fieldError) setFieldError(null);
        }}
        onSubmit={submit}
      />
      <AppText variant="caption" color="secondary">
        {action === 'correct'
          ? `You entered ${formatExactRupees(ride.lastPaise)}. People who already said they paid will be asked to pay the new amount.`
          : ride.lastPaise > 0
            ? `The last amount was ${formatExactRupees(ride.lastPaise)}. Enter what the meter shows now, not the difference.`
            : 'Enter what the meter shows now. VROAM works out each person’s part.'}
      </AppText>

      {(action === 'others' || action === 'handOver') && others.length > 0 ? (
        <View style={styles.group}>
          <AppText variant="section" accessibilityRole="header">
            {action === 'others' ? 'Who’s getting off?' : 'Anyone else getting off here?'}
          </AppText>
          {others.map((p) => (
            <CheckRow
              key={p.memberId}
              label={p.name}
              checked={offIds.includes(p.memberId)}
              onPress={() => setOffIds(toggle(offIds, p.memberId))}
            />
          ))}
        </View>
      ) : null}
      {action === 'others' && waiting.length > 0 ? (
        <View style={styles.group}>
          <AppText variant="section" accessibilityRole="header">
            Who’s getting in?
          </AppText>
          {waiting.map((p) => (
            <CheckRow
              key={p.memberId}
              label={`${p.name} got in`}
              checked={onIds.includes(p.memberId)}
              onPress={() => setOnIds(toggle(onIds, p.memberId))}
            />
          ))}
        </View>
      ) : null}

      {action === 'handOver' ? (
        <View style={styles.group} testID="meter-next-collector">
          <AppText variant="section" accessibilityRole="header">
            Who pays the driver next?
          </AppText>
          {staying.length === 0 ? (
            <InfoPanel
              title="Nobody would be left"
              message="If everyone is getting off here, go back and tap “End of ride” instead."
            />
          ) : staying.length === 1 && next ? (
            <AppText variant="body">
              {next.name} is the only one left, so they pay the driver. Pay {next.name} your part
              {ride.heldPaise > 0
                ? ` and the ${formatExactRupees(ride.heldPaise)} you received.`
                : '.'}
            </AppText>
          ) : (
            <>
              <ChoiceChipGroup label="Who pays the driver next">
                {staying.map((p) => (
                  <ChoiceChip
                    key={p.memberId}
                    label={p.name}
                    selected={p.memberId === next?.memberId}
                    onPress={() => {
                      setNextId(p.memberId);
                      setAgreed(false);
                    }}
                  />
                ))}
              </ChoiceChipGroup>
              {next && !nextAgreed ? (
                <CheckRow
                  label={`${next.name} agreed in person`}
                  checked={agreed}
                  onPress={() => setAgreed(!agreed)}
                />
              ) : next ? (
                <AppText variant="caption" color="secondary">
                  {next.name} agreed to pay the driver.
                </AppText>
              ) : null}
            </>
          )}
        </View>
      ) : null}
      {action === 'handOver' && unanswered.length > 0 ? (
        <InfoPanel
          testID="meter-unanswered"
          title={`${listNames(unanswered.map((d) => d.name))} said they paid you`}
          message="If you’ve received it, go back and tap Received first, so you pass on one amount. You can also do it later."
        />
      ) : null}
      {action === 'takeOver' ? (
        <InfoPanel
          title={`Has ${ride.collector.name} got off?`}
          message={`Use this only if they left without handing over. ${ride.collector.name} will owe you their part and any money they received, and riders will pay you from now.`}
        />
      ) : null}
      {action === 'getOff' || action === 'others' ? (
        <CheckRow
          label="I’m not sure of the exact amount"
          checked={estimated}
          onPress={() => setEstimated(!estimated)}
        />
      ) : null}
      {error ? (
        <InfoPanel
          testID="meter-stop-error"
          tone="danger"
          live
          title="Not saved"
          message={error.message}
        />
      ) : null}
    </Screen>
  );
}

function CheckRow({
  label,
  checked,
  onPress,
}: {
  label: string;
  checked: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked }}
      onPress={onPress}
      style={styles.checkRow}
    >
      <Checkbox checked={checked} />
      <AppText variant="body" style={styles.checkLabel}>
        {label}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  group: { gap: spacing.lg },
  checkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    minHeight: sizes.minTouchTarget,
  },
  checkLabel: { flex: 1 },
});
