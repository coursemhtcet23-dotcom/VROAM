import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  AppBar,
  AppText,
  Avatar,
  Button,
  ConfirmationSheet,
  Divider,
  ErrorState,
  InfoPanel,
  PaymentSkeleton,
  Screen,
  SkeletonArea,
  StatusPill,
  SummaryCard,
} from '../../components';
import { formatExactRupees } from '../../features/rides/fares';
import {
  dueTotal,
  othersInAuto,
  stopLine,
  type MeterAction,
  type MeterDue,
  type MeterPerson,
  type MeterRide,
} from '../../features/rides/meter';
import type { RideError, RideResult } from '../../features/rides/ridesRepository';
import { rideReference } from '../../features/rides/rideSummary';
import { useRidesRepository } from '../../features/rides/RidesProvider';
import { dueStatusCopy, methodLabel, needsPayment } from '../../features/rides/settlement';
import { useMeterRide } from '../../features/rides/useSettlement';
import type { RootStackScreenProps } from '../../navigation/types';
import { sizes, spacing } from '../../theme';
import { dueBreakdown } from './MeterPayScreen';
import { MeterSwitch } from './MeterSwitch';

type Answer = { due: MeterDue; received: boolean };

/**
 * An auto paid for as people get off (docs/METER_SPLIT_SPEC.md; no Figma frames, existing
 * components only): who is in the auto, who pays the driver, what the signed-in person owes or
 * is owed, and the one or two things they can do next. Reloads by itself when the ride changes.
 * VROAM holds no money; only the person owed can say a payment arrived.
 */
export function MeterRideScreen({ navigation, route }: RootStackScreenProps<'MeterRide'>) {
  const repository = useRidesRepository();
  const { rideId } = route.params;
  const { state, reload, refresh } = useMeterRide(rideId);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<RideError | null>(null);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [asking, setAsking] = useState(false);
  const inFlight = useRef(false);

  const data = state.status === 'ready' && state.result.ok ? state.result.data : null;
  const ride = data?.flow === 'meter' ? data : null;

  /** Runs one change at a time, then shows what the database has now. */
  const run = async (key: string, change: () => Promise<RideResult<unknown>>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(key);
    setError(null);
    const result = await change();
    inFlight.current = false;
    setBusy(null);
    setAnswer(null);
    setAsking(false);
    if (!result.ok) setError(result.error);
    void refresh();
  };
  const go = (action: MeterAction) => navigation.navigate('MeterStop', { rideId, action });

  return (
    <Screen
      testID="meter-ride-screen"
      header={
        <AppBar title={rideReference(rideId)} subtitle="Your ride" onBack={navigation.goBack} />
      }
      footer={ride ? <MainActions ride={ride} onAction={go} /> : undefined}
    >
      {answer ? (
        <ConfirmationSheet
          visible
          title={
            answer.received
              ? `Did you receive ${formatExactRupees(dueTotal(answer.due))} from ${answer.due.name}?`
              : `${formatExactRupees(dueTotal(answer.due))} from ${answer.due.name} hasn’t arrived?`
          }
          message={
            answer.received
              ? 'Check your UPI app or the cash first. This can’t be undone.'
              : `${answer.due.name} will be told to check and pay again if they need to.`
          }
          confirmLabel={answer.received ? 'Yes, I received it' : 'Not received'}
          confirmVariant={answer.received ? 'success' : 'destructive'}
          cancelLabel="Go back"
          busy={busy === answer.due.id}
          onConfirm={() =>
            void run(answer.due.id, () =>
              answer.received
                ? repository.confirmMeterDue(answer.due.id)
                : repository.disputeMeterDue(answer.due.id),
            )
          }
          onCancel={() => setAnswer(null)}
        />
      ) : null}

      {state.status === 'loading' ? (
        <SkeletonArea label="Loading your ride…" testID="meter-ride-loading">
          <PaymentSkeleton />
        </SkeletonArea>
      ) : !state.result.ok ? (
        <ErrorState
          status={state.result.error.kind === 'notFound' ? 'Not available' : 'Couldn’t load'}
          title={
            state.result.error.kind === 'notFound'
              ? 'This ride isn’t available'
              : 'Your ride didn’t load'
          }
          description={
            state.result.error.kind === 'notFound'
              ? 'Only people who travelled on this ride can see it.'
              : state.result.error.message
          }
          onRetry={state.result.error.kind === 'notFound' ? undefined : reload}
        />
      ) : !ride ? (
        <InfoPanel
          testID="meter-ride-total"
          title="One fare for the whole ride"
          message="This ride’s creator enters the total fare at the end, and it is split equally."
        />
      ) : (
        <>
          <Heading ride={ride} />
          {error ? (
            <InfoPanel
              testID="meter-ride-error"
              tone="danger"
              live
              title="Not updated"
              message={error.message}
            />
          ) : null}
          {ride.me.isProposed && !ride.proposalAccepted ? (
            <View style={styles.group} testID="meter-asked">
              <InfoPanel
                live
                title={`${ride.collector.name} asks you to pay the driver`}
                message="Riders pay you as they get off, and you pay the driver at the end."
              />
              <Button
                label="Yes, I’ll pay the driver"
                loading={busy === 'accept'}
                disabled={busy !== null}
                onPress={() =>
                  void run('accept', () => repository.respondToCollectorRole(rideId, true))
                }
              />
              <Button
                label="No, ask someone else"
                variant="secondary"
                loading={busy === 'decline'}
                disabled={busy !== null}
                onPress={() =>
                  void run('decline', () => repository.respondToCollectorRole(rideId, false))
                }
              />
            </View>
          ) : null}

          <Dues
            title="You owe"
            dues={ride.dues.filter((d) => d.direction === 'you_owe')}
            render={(due) =>
              needsPayment(due.status) ? (
                <Button
                  label={`Pay ${due.name} ${formatExactRupees(dueTotal(due))}`}
                  disabled={busy !== null}
                  onPress={() => navigation.navigate('MeterPay', { rideId, dueId: due.id })}
                />
              ) : due.status === 'payer_reported' ? (
                <Button
                  label="I haven’t paid yet"
                  variant="secondary"
                  loading={busy === due.id}
                  disabled={busy !== null}
                  accessibilityHint="Withdraws your payment report"
                  onPress={() => void run(due.id, () => repository.withdrawMeterReport(due.id))}
                />
              ) : null
            }
          />
          <Dues
            title="Owed to you"
            dues={ride.dues.filter((d) => d.direction === 'owed_to_you')}
            action={
              ride.dues.some((d) => d.direction === 'owed_to_you' && needsPayment(d.status)) ? (
                <Button
                  label="Show payment QR"
                  onPress={() => navigation.navigate('PaymentQr', { rideId, meter: true })}
                />
              ) : null
            }
            render={(due) =>
              due.status === 'confirmed' ? null : (
                <View style={styles.pair}>
                  <Button
                    label="Received"
                    variant="success"
                    style={styles.half}
                    disabled={busy !== null}
                    accessibilityHint={`You received ${formatExactRupees(dueTotal(due))} from ${due.name}`}
                    onPress={() => setAnswer({ due, received: true })}
                  />
                  {due.status === 'payer_reported' ? (
                    <Button
                      label="Not received"
                      variant="secondary"
                      style={styles.half}
                      disabled={busy !== null}
                      accessibilityHint={`The payment from ${due.name} hasn’t arrived`}
                      onPress={() => setAnswer({ due, received: false })}
                    />
                  ) : null}
                </View>
              )
            }
          />

          <View style={styles.group}>
            <AppText variant="section" accessibilityRole="header">
              People
            </AppText>
            <View>
              {ride.people.map((person) => (
                <PersonRow
                  key={person.memberId}
                  ride={ride}
                  person={person}
                  busy={busy}
                  asking={asking}
                  onSetIn={(inAuto) =>
                    void run(person.memberId, () =>
                      repository.setInAuto(rideId, ride.version, person.memberId, inAuto),
                    )
                  }
                  onAsk={(inPerson) =>
                    void run(person.memberId, () =>
                      repository.proposeCollector(rideId, person.memberId, inPerson),
                    )
                  }
                />
              ))}
            </View>
          </View>

          {ride.stops.length > 0 ? (
            <SummaryCard
              title="Amounts so far"
              testID="meter-stops"
              rows={ride.stops.map((stop) => ({
                label: `${formatExactRupees(stop.amountPaise)}${stop.estimated ? ' (estimated)' : ''}`,
                value: stopLine(ride, stop),
              }))}
            />
          ) : null}
          {ride.rideStatus === 'in_progress' ? (
            <MoreActions
              ride={ride}
              asking={asking}
              onAsk={() => setAsking(!asking)}
              onAction={go}
            />
          ) : null}
          {ride.canSwitch ? (
            <MeterSwitch
              rideId={rideId}
              to="total"
              onSwitched={() => navigation.replace('EnterFare', { rideId })}
            />
          ) : null}
        </>
      )}
    </Screen>
  );
}

function Heading({ ride }: { ride: MeterRide }) {
  const mine = ride.me.sharePaise ?? 0;
  const paying = ride.me.isCollector
    ? 'You’re paying the driver'
    : `${ride.collector.name} is paying the driver`;
  if (ride.rideStatus === 'in_progress') {
    return (
      <View style={styles.group}>
        <StatusPill label="In progress" />
        <AppText variant="title" accessibilityRole="header">
          {paying}
        </AppText>
        <AppText variant="subtitle" color="secondary">
          {ride.me.isCollector
            ? 'Riders pay you for their part when they get off. Pay the driver when the ride ends.'
            : ride.me.state === 'off'
              ? 'You’ve got off. Your part won’t change unless the last amount is corrected.'
              : ride.me.state === 'later'
                ? 'You’re marked as not in the auto yet, so you aren’t paying for this part.'
                : `When you get off, enter the amount on the meter and pay ${ride.collector.name} your part.`}
        </AppText>
      </View>
    );
  }
  const done = ride.rideStatus === 'completed';
  return (
    <View style={styles.group}>
      <StatusPill label={done ? 'Completed' : 'Settling up'} tone={done ? 'success' : 'brand'} />
      <AppText variant="title" accessibilityRole="header">
        Your part was {formatExactRupees(mine)}
      </AppText>
      <AppText variant="subtitle" color="secondary">
        {done
          ? 'Every payment is settled.'
          : 'The ride completes by itself once every payment is received.'}
      </AppText>
      {ride.farePaise !== null ? (
        <SummaryCard
          title="Final fare"
          testID="meter-final"
          rows={[
            { label: 'Total', value: formatExactRupees(ride.farePaise) },
            ...ride.people.map((p) => ({
              label: p.isMe ? `${p.name} (You)` : p.name,
              value: formatExactRupees(p.sharePaise ?? 0),
            })),
          ]}
        />
      ) : null}
    </View>
  );
}

function MainActions({
  ride,
  onAction,
}: {
  ride: MeterRide;
  onAction: (action: MeterAction) => void;
}) {
  if (ride.rideStatus !== 'in_progress' || ride.me.state !== 'on') return null;
  const collecting = ride.me.isCollector;
  const alone = othersInAuto(ride).length === 0;
  return (
    <View style={styles.group}>
      {collecting && alone ? null : (
        <Button
          label="I’m getting off"
          onPress={() => onAction(collecting ? 'handOver' : 'getOff')}
        />
      )}
      {collecting ? (
        <Button
          label="End of ride"
          variant={alone ? 'primary' : 'secondary'}
          accessibilityHint="Enter the final amount you pay the driver"
          onPress={() => onAction('finish')}
        />
      ) : null}
    </View>
  );
}

function MoreActions({
  ride,
  asking,
  onAsk,
  onAction,
}: {
  ride: MeterRide;
  asking: boolean;
  onAsk: () => void;
  onAction: (action: MeterAction) => void;
}) {
  if (ride.me.state !== 'on') return null;
  if (!ride.me.isCollector) {
    return (
      <Button
        label="I’m paying the driver now"
        variant="tertiary"
        onPress={() => onAction('takeOver')}
      />
    );
  }
  return (
    <View style={styles.group}>
      {ride.people.some((p) => !p.isMe && p.state !== 'off') ? (
        <Button
          label="Someone is getting off or in"
          variant="secondary"
          onPress={() => onAction('others')}
        />
      ) : null}
      {othersInAuto(ride).length > 0 ? (
        <Button
          label={asking ? 'Keep paying the driver myself' : 'Ask someone else to pay the driver'}
          variant="tertiary"
          onPress={onAsk}
        />
      ) : null}
      {ride.canCorrect ? (
        <Button
          label="Correct the last amount"
          variant="tertiary"
          onPress={() => onAction('correct')}
        />
      ) : null}
    </View>
  );
}

function Dues({
  title,
  dues,
  action = null,
  render,
}: {
  title: string;
  dues: MeterDue[];
  action?: React.ReactNode;
  render: (due: MeterDue) => React.ReactNode;
}) {
  if (dues.length === 0) return null;
  return (
    <View style={styles.group} testID={`meter-dues-${dues[0]?.direction}`}>
      <AppText variant="section" accessibilityRole="header">
        {title}
      </AppText>
      {action}
      {dues.map((due, index) => {
        const status = dueStatusCopy[due.status];
        return (
          <View key={due.id} style={styles.due} testID={`meter-due-${due.id}`}>
            {index > 0 ? <Divider /> : null}
            <View style={styles.dueTop}>
              <AppText variant="subtitleStrong" style={styles.grow}>
                {due.name}
              </AppText>
              <AppText variant="label">{formatExactRupees(dueTotal(due))}</AppText>
            </View>
            <AppText variant="caption" color="secondary">
              {dueBreakdown(due)}
              {due.method && !needsPayment(due.status) ? ` · by ${methodLabel(due.method)}` : ''}
            </AppText>
            <StatusPill label={status.label} tone={status.tone} />
            {render(due)}
          </View>
        );
      })}
    </View>
  );
}

const stateLabel = { on: 'In the auto', off: 'Got off', later: 'Not in the auto yet' } as const;

function PersonRow({
  ride,
  person,
  busy,
  asking,
  onSetIn,
  onAsk,
}: {
  ride: MeterRide;
  person: MeterPerson;
  busy: string | null;
  asking: boolean;
  onSetIn: (inAuto: boolean) => void;
  onAsk: (agreedInPerson: boolean) => void;
}) {
  const live = ride.rideStatus === 'in_progress';
  const details = [
    ...(live ? [stateLabel[person.state]] : []),
    ...(person.isCollector ? [live ? 'Paying the driver' : 'Paid the driver'] : []),
    ...(live && person.isProposed
      ? [ride.proposalAccepted ? 'Will pay the driver next' : 'Asked to pay the driver']
      : []),
  ];
  const mine = live && ride.me.isCollector && !person.isMe;
  return (
    <View style={styles.person}>
      <View style={styles.personTop} accessible>
        <Avatar
          size={sizes.selectionAvatar}
          name={person.name}
          source={person.photoUrl ? { uri: person.photoUrl } : undefined}
        />
        <View style={styles.grow}>
          <AppText variant="label">{person.isMe ? `${person.name} (You)` : person.name}</AppText>
          {details.length > 0 ? (
            <AppText variant="caption" color="secondary">
              {details.join(' · ')}
            </AppText>
          ) : null}
        </View>
      </View>
      {mine && asking && person.state === 'on' ? (
        <View style={styles.pair}>
          <Button
            label={`Ask ${person.name}`}
            variant="secondary"
            style={styles.half}
            loading={busy === person.memberId}
            disabled={busy !== null}
            onPress={() => onAsk(false)}
          />
          <Button
            label="Agreed in person"
            variant="secondary"
            style={styles.half}
            disabled={busy !== null}
            accessibilityHint={`${person.name} already agreed to pay the driver`}
            onPress={() => onAsk(true)}
          />
        </View>
      ) : mine && !asking && !ride.started && person.state !== 'off' ? (
        <Button
          label={
            person.state === 'on'
              ? `${person.name} isn’t in the auto yet`
              : `${person.name} is in the auto`
          }
          variant="tertiary"
          loading={busy === person.memberId}
          disabled={busy !== null}
          onPress={() => onSetIn(person.state !== 'on')}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: spacing.lg },
  due: { gap: spacing.md },
  dueTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  grow: { flex: 1 },
  pair: { flexDirection: 'row', gap: spacing.lg },
  half: { flex: 1, alignSelf: 'auto' },
  person: { gap: spacing.sm, paddingVertical: spacing.md },
  personTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    minHeight: sizes.minTouchTarget,
  },
});
