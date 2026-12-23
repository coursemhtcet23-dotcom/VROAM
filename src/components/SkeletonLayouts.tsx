import { Fragment } from 'react';
import { StyleSheet, useWindowDimensions, View, type DimensionValue } from 'react-native';

import { colors, radius, sizes, spacing, typography } from '../theme';
import { Divider } from './Divider';
import { Skeleton } from './Skeleton';

/**
 * Placeholder layouts for VROAM-19. Each mirrors the size and spacing of the real content it
 * stands in for, so nothing jumps when the content arrives, and shows only shapes: no text,
 * amounts, actions, statuses or pins the user may not have. Put them inside a SkeletonArea,
 * which adds the loading label, the delay and the pulse.
 */

/** A status pill's outline (StatusPill: 11 pt text, 5 pt vertical padding). */
function PillSkeleton({ width = 64 }: { width?: number }) {
  const { fontScale } = useWindowDimensions();
  return (
    <Skeleton
      shape="box"
      width={width}
      height={typography.microStrong.lineHeight * fontScale + 10}
      radius={radius.sm}
    />
  );
}

export type ListSkeletonRow =
  /** CommunityRow: 48 pt crest, name and member line (Home). */
  | 'community'
  /** CommunitySelectRow: 34 pt crest, name and access line, no checkbox or status. */
  | 'communitySelect'
  /** Ride audience step: 20 pt crest and name, no checkbox. */
  | 'audience'
  /** RideCard in the community feed: accent, route, departure and host. */
  | 'ride'
  /** A ride on the Rides tab: route with a status pill, then a caption. */
  | 'rideHistory'
  /** Notification: title, message and time, without the unread dot. */
  | 'notification'
  /** RequestCard: 34 pt photo, name and route, without Accept/Reject. */
  | 'request'
  /** Title, caption and a status pill (payment history, admin lists). */
  | 'text'
  /** Ride chat message: 34 pt photo, name and time, two lines of text (VROAM-21). */
  | 'message';

function CommunityRowSkeleton({ select }: { select: boolean }) {
  return (
    <View style={[styles.avatarRow, select ? styles.selectRow : styles.communityRow]}>
      <Skeleton shape="circle" size={select ? sizes.selectionAvatar : sizes.communityAvatar} />
      <View style={styles.labels}>
        <Skeleton shape="line" variant="label" width="60%" />
        <Skeleton shape="line" variant="caption" width={select ? '45%' : '30%'} />
      </View>
    </View>
  );
}

/** The ride audience step's crest size (AudienceStepScreen). */
const AUDIENCE_CREST = 20;

function AudienceRowSkeleton() {
  return (
    <View style={styles.audienceRow}>
      <Skeleton shape="circle" size={AUDIENCE_CREST} />
      <Skeleton shape="line" variant="label" width="50%" />
    </View>
  );
}

function RideRowSkeleton() {
  return (
    <View style={styles.rideItem}>
      <View style={styles.rideCard}>
        <Skeleton shape="box" width={sizes.routeAccentWidth} style={styles.accent} />
        <View style={styles.rideBody}>
          <Skeleton shape="line" variant="routeTitle" width="75%" />
          <Skeleton shape="line" variant="subtitle" width="40%" />
          <Skeleton shape="line" variant="caption" width="55%" />
          <View style={styles.hostRow}>
            <Skeleton shape="circle" size={sizes.hostAvatar} />
            <Skeleton shape="line" variant="caption" width="35%" />
          </View>
        </View>
      </View>
      <Divider />
    </View>
  );
}

function RideHistoryRowSkeleton() {
  return (
    <View style={styles.historyRow}>
      <View style={styles.historyTop}>
        <View style={styles.grow}>
          <Skeleton shape="line" variant="routeTitle" width="70%" />
        </View>
        <PillSkeleton />
      </View>
      <Skeleton shape="line" variant="caption" width="55%" />
    </View>
  );
}

function NotificationRowSkeleton() {
  return (
    <View style={styles.notificationRow}>
      {/* Keeps the unread dot's space; a grey dot would suggest an unread notification. */}
      <View style={styles.dotSpace} />
      <View style={styles.notificationText}>
        <Skeleton shape="line" variant="subtitle" width="50%" />
        <Skeleton shape="line" variant="caption" width="90%" />
        <Skeleton shape="line" variant="micro" width="25%" />
      </View>
    </View>
  );
}

function RequestRowSkeleton() {
  return (
    <View style={styles.requestRow}>
      <Skeleton shape="circle" size={sizes.selectionAvatar} />
      <View style={styles.labels}>
        <Skeleton shape="line" variant="label" width="45%" />
        <Skeleton shape="line" variant="caption" width="70%" />
        <Skeleton shape="line" variant="caption" width="60%" />
      </View>
    </View>
  );
}

function TextRowSkeleton() {
  return (
    <View style={styles.textRow}>
      <Skeleton shape="line" variant="subtitleStrong" width="60%" />
      <Skeleton shape="line" variant="caption" width="80%" />
      <PillSkeleton width={72} />
    </View>
  );
}

function MessageRowSkeleton() {
  return (
    <View style={styles.requestRow}>
      <Skeleton shape="circle" size={sizes.selectionAvatar} />
      <View style={styles.labels}>
        <Skeleton shape="line" variant="label" width="35%" />
        <Skeleton shape="line" variant="body" width="85%" />
        <Skeleton shape="line" variant="body" width="55%" />
      </View>
    </View>
  );
}

function RowSkeleton({ row }: { row: ListSkeletonRow }) {
  switch (row) {
    case 'community':
      return <CommunityRowSkeleton select={false} />;
    case 'communitySelect':
      return <CommunityRowSkeleton select />;
    case 'audience':
      return <AudienceRowSkeleton />;
    case 'ride':
      return <RideRowSkeleton />;
    case 'rideHistory':
      return <RideHistoryRowSkeleton />;
    case 'notification':
      return <NotificationRowSkeleton />;
    case 'request':
      return <RequestRowSkeleton />;
    case 'text':
      return <TextRowSkeleton />;
    case 'message':
      return <MessageRowSkeleton />;
  }
}

export interface ListSkeletonProps {
  row: ListSkeletonRow;
  /** Rows to show; defaults to 4. */
  count?: number;
  /**
   * `between` (default): a divider between rows, as most lists. `after`: a divider after
   * each row, as Home's communities. `none`: no dividers, as the Communities list. Ride rows
   * carry their own divider, as the feed does.
   */
  dividers?: 'between' | 'after' | 'none';
  /** Adds the day heading line the community feed shows above its rides. */
  heading?: boolean;
  /** Each row gets `${testID}-row`. */
  testID?: string;
}

/** Placeholder rows for a list that is loading for the first time. */
export function ListSkeleton({
  row,
  count = 4,
  dividers = 'between',
  heading = false,
  testID,
}: ListSkeletonProps) {
  const rows = Array.from({ length: count }, (_, index) => index);
  const rowID = testID ? `${testID}-row` : undefined;
  if (row === 'ride') {
    return (
      <View style={styles.feed} testID={testID}>
        {heading ? (
          <Skeleton shape="line" variant="subtitle" width="25%" style={styles.dayHeading} />
        ) : null}
        {rows.map((index) => (
          <View key={index} testID={rowID}>
            <RideRowSkeleton />
          </View>
        ))}
      </View>
    );
  }
  return (
    <View testID={testID} style={dividers === 'none' ? styles.undivided : undefined}>
      {rows.map((index) => (
        <Fragment key={index}>
          {dividers === 'between' && index > 0 ? <Divider /> : null}
          <View testID={rowID}>
            <RowSkeleton row={row} />
          </View>
          {dividers === 'after' ? <Divider /> : null}
        </Fragment>
      ))}
    </View>
  );
}

/** SummaryCard's frame with label/value rows, as on ride, request and payment screens. */
function SummaryCardSkeleton({ rows }: { rows: number }) {
  return (
    <View style={styles.card}>
      <Skeleton shape="line" variant="subtitleStrong" width="35%" />
      {Array.from({ length: rows }, (_, index) => (
        <View key={index} style={styles.cardRow}>
          <Skeleton shape="line" variant="captionMedium" width={103} />
          <View style={styles.grow}>
            <Skeleton
              shape="line"
              variant="subtitleStrong"
              width={VALUE_WIDTHS[index % VALUE_WIDTHS.length]}
            />
          </View>
        </View>
      ))}
    </View>
  );
}

const VALUE_WIDTHS: readonly DimensionValue[] = ['70%', '50%', '85%', '60%'];

export interface RideDetailSkeletonProps {
  /** The status pill, route title and departure line; off when the screen shows its own title. */
  heading?: boolean;
  /** Rows in the summary card; defaults to 4. 0 leaves the card out (e.g. the lobby). */
  summaryRows?: number;
  /** Member rows under the card (ride lobby); defaults to none. */
  members?: number;
}

/** Placeholder for one ride: heading, summary card and, in the lobby, its members. */
export function RideDetailSkeleton({
  heading = true,
  summaryRows = 4,
  members = 0,
}: RideDetailSkeletonProps) {
  return (
    <>
      {heading ? (
        <View style={styles.heading}>
          <PillSkeleton width={88} />
          <Skeleton shape="line" variant="title" width="85%" />
          <Skeleton shape="line" variant="body" width="70%" />
        </View>
      ) : null}
      {summaryRows > 0 ? <SummaryCardSkeleton rows={summaryRows} /> : null}
      {members > 0 ? (
        <View>
          {Array.from({ length: members }, (_, index) => (
            <View key={index} style={styles.memberRow}>
              <Skeleton shape="circle" size={sizes.selectionAvatar} />
              <Skeleton shape="line" variant="label" width="45%" />
            </View>
          ))}
        </View>
      ) : null}
    </>
  );
}

/**
 * Placeholder for the riders under a loaded ride (RiderPinList, VROAM-18): a heading and one
 * row with the number box and text lines. No map or pin shapes, so it never suggests a pin
 * the user can't see.
 */
export function RiderPinsSkeleton() {
  return (
    <View style={styles.pinsSection}>
      <Skeleton shape="line" variant="section" width="30%" />
      <View style={styles.pinRow}>
        <Skeleton shape="box" width={32} height={32} radius={radius.md} />
        <View style={styles.pinText}>
          <Skeleton shape="line" variant="label" width="45%" />
          <Skeleton shape="line" variant="caption" width="70%" />
          <Skeleton shape="line" variant="caption" width="60%" />
        </View>
      </View>
    </View>
  );
}

export interface PaymentSkeletonProps {
  /** Rows in the summary card; defaults to 3. */
  rows?: number;
}

/**
 * Placeholder for a payment screen: a heading and a summary card. No large amount or
 * actions, since the user may have nothing to pay or confirm.
 */
export function PaymentSkeleton({ rows = 3 }: PaymentSkeletonProps) {
  return (
    <>
      <View style={styles.heading}>
        <Skeleton shape="line" variant="section" width="45%" />
        <Skeleton shape="line" variant="body" width="80%" />
      </View>
      <SummaryCardSkeleton rows={rows} />
    </>
  );
}

export interface FormSkeletonProps {
  /** Fields to show; defaults to 1. 0 shows text lines only (no input to suggest). */
  fields?: number;
  /** Help or body text lines under the fields; defaults to 1. */
  lines?: number;
}

/** Placeholder for a form: labelled input boxes and help lines. */
export function FormSkeleton({ fields = 1, lines = 1 }: FormSkeletonProps) {
  return (
    <>
      {Array.from({ length: fields }, (_, index) => (
        <View key={index} style={styles.field}>
          <Skeleton shape="line" variant="subtitle" width="35%" />
          <Skeleton shape="box" height={sizes.minTouchTarget} radius={radius.sm} />
        </View>
      ))}
      {lines > 0 ? (
        <View style={styles.formLines}>
          {Array.from({ length: lines }, (_, index) => (
            <Skeleton
              key={index}
              shape="line"
              variant={fields > 0 ? 'micro' : 'body'}
              width={LINE_WIDTHS[index % LINE_WIDTHS.length]}
            />
          ))}
        </View>
      ) : null}
    </>
  );
}

const LINE_WIDTHS: readonly DimensionValue[] = ['70%', '90%', '80%', '60%'];

const styles = StyleSheet.create({
  grow: { flex: 1 },
  labels: { flex: 1, gap: spacing.xxs },
  avatarRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg, paddingHorizontal: 2 },
  communityRow: { paddingVertical: 13 },
  selectRow: { paddingVertical: 11, minHeight: sizes.minTouchTarget },
  feed: { gap: spacing.lg },
  dayHeading: { marginTop: spacing.md },
  rideItem: { gap: spacing.lg },
  rideCard: { flexDirection: 'row', gap: spacing.lg },
  accent: { alignSelf: 'stretch', borderRadius: radius.sm / 4 },
  rideBody: { flex: 1, gap: 5, paddingVertical: spacing.xs },
  hostRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  historyRow: { gap: spacing.xs, paddingVertical: spacing.xl, minHeight: sizes.minTouchTarget },
  historyTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  notificationRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.lg,
    paddingVertical: spacing.xl,
    minHeight: sizes.minTouchTarget,
  },
  dotSpace: { width: 8 },
  notificationText: { flex: 1, gap: spacing.xs },
  requestRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.lg,
    paddingVertical: spacing.xl,
  },
  textRow: { gap: spacing.sm, paddingVertical: spacing.xl, minHeight: sizes.minTouchTarget },
  heading: { gap: spacing.lg },
  card: {
    backgroundColor: colors.surfaceMuted,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: 14,
    gap: 11,
  },
  cardRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.xl },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    minHeight: sizes.minTouchTarget,
    paddingVertical: spacing.md,
  },
  field: { gap: spacing.sm },
  formLines: { gap: spacing.xs },
  undivided: { gap: spacing.sm },
  audienceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    minHeight: sizes.minTouchTarget,
    paddingHorizontal: 2,
  },
  pinsSection: { gap: spacing.md },
  pinRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.lg,
    paddingVertical: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  pinText: { flex: 1, gap: spacing.xs },
});
