import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  AppBar,
  AppText,
  Button,
  CommunitySelectRow,
  ConfirmationSheet,
  Divider,
  EmptyState,
  ErrorState,
  InfoPanel,
  ListSkeleton,
  Screen,
  SkeletonArea,
} from '../../components';
import type { Community } from '../../features/communities/communitiesRepository';
import { useCommunityDirectory } from '../../features/communities/CommunitiesProvider';
import {
  accessLine,
  detailLine,
  isJoinable,
  membershipPill,
} from '../../features/communities/communityCopy';
import { spacing } from '../../theme';

export interface CommunitiesScreenProps {
  /**
   * `onboarding`: setup step; the footer continues even with nothing selected.
   * `manage`: from Home/Profile; the footer joins the selection and stays on the screen.
   */
  mode: 'onboarding' | 'manage';
  onBack: () => void;
  /** Onboarding only: called after every selected join/request succeeded. */
  onContinue?: () => void;
  testID?: string;
}

interface Feedback {
  tone: 'brand' | 'danger';
  title: string;
  message: string;
}

const summarize = (joined: number, requested: number): string => {
  const parts: string[] = [];
  if (joined) parts.push(`Joined ${joined} ${joined === 1 ? 'community' : 'communities'}.`);
  if (requested) {
    parts.push(`${requested} ${requested === 1 ? 'request' : 'requests'} sent for approval.`);
  }
  return parts.join(' ');
};

/**
 * Community selection (Figma 2:18). Lists active communities from the database with the
 * user's own membership state. Open communities join instantly; restricted ones create a
 * pending request. An active membership can be left (with confirmation). All rules are
 * enforced by the changelog 004 functions; the UI only reflects their results.
 */
export function CommunitiesScreen({ mode, onBack, onContinue, testID }: CommunitiesScreenProps) {
  const { state, reload, loadMore, join, leave } = useCommunityDirectory();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [leaving, setLeaving] = useState<Community | null>(null);
  const [leaveBusy, setLeaveBusy] = useState(false);

  const toggle = (id: string) => {
    setFeedback(null);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const submit = async () => {
    if (state.status !== 'ready') return;
    const chosen = state.communities.filter((c) => selected.has(c.id));
    if (chosen.length === 0) {
      if (mode === 'onboarding') onContinue?.();
      return;
    }

    setSubmitting(true);
    setFeedback(null);
    let joined = 0;
    let requested = 0;
    const failures: string[] = [];
    const succeeded = new Set<string>();
    // One at a time: each call is its own server transaction, and the results stay readable.
    for (const community of chosen) {
      const result = await join(community.id);
      if (result.ok) {
        succeeded.add(community.id);
        if (result.data === 'active') joined += 1;
        else requested += 1;
      } else {
        failures.push(`${community.name}: ${result.error.message}`);
      }
    }
    setSelected((prev) => new Set([...prev].filter((id) => !succeeded.has(id))));
    setSubmitting(false);

    if (failures.length === 0 && mode === 'onboarding') {
      onContinue?.();
      return;
    }
    setFeedback(
      failures.length
        ? {
            tone: 'danger',
            title: 'Some communities weren’t joined',
            message: [summarize(joined, requested), ...failures].filter(Boolean).join('\n'),
          }
        : { tone: 'brand', title: 'Done', message: summarize(joined, requested) },
    );
  };

  const confirmLeave = async () => {
    if (!leaving) return;
    setLeaveBusy(true);
    const result = await leave(leaving.id);
    setLeaveBusy(false);
    setFeedback(
      result.ok
        ? { tone: 'brand', title: 'Left community', message: `You left ${leaving.name}.` }
        : { tone: 'danger', title: 'Couldn’t leave', message: result.error.message },
    );
    setLeaving(null);
  };

  const rowFor = (community: Community) => {
    const crest = community.logoUrl ? { uri: community.logoUrl } : undefined;
    const common = {
      name: community.name,
      subtitle: accessLine(community),
      detail: detailLine(community),
      crest,
      disabled: submitting,
    };
    if (isJoinable(community.membershipStatus)) {
      return (
        <CommunitySelectRow
          key={community.id}
          {...common}
          trailing={{
            kind: 'select',
            checked: selected.has(community.id),
            onToggle: () => toggle(community.id),
          }}
        />
      );
    }
    const pill = membershipPill(community.membershipStatus);
    if (!pill) return null;
    return (
      <CommunitySelectRow
        key={community.id}
        {...common}
        trailing={{
          kind: 'status',
          ...pill,
          ...(community.membershipStatus === 'active'
            ? { onPress: () => setLeaving(community), hint: 'Opens an option to leave' }
            : {}),
        }}
      />
    );
  };

  const selectedCount = selected.size;
  const footerLabel =
    mode === 'onboarding'
      ? 'Continue with selected'
      : selectedCount
        ? `Join selected (${selectedCount})`
        : 'Join selected';

  return (
    <Screen
      testID={testID}
      header={
        <AppBar
          title="Join communities"
          subtitle="Choose communities to join or apply to"
          onBack={onBack}
        />
      }
      footer={
        <Button
          label={footerLabel}
          onPress={() => void submit()}
          loading={submitting}
          disabled={
            state.status === 'loading' || (mode === 'manage' && selectedCount === 0) || submitting
          }
        />
      }
    >
      <AppText variant="caption" color="secondary">
        Open groups are instant. Restricted groups require approval.
      </AppText>
      <Divider />

      {feedback ? (
        <InfoPanel
          tone={feedback.tone}
          title={feedback.title}
          message={feedback.message}
          live
          testID="communities-feedback"
        />
      ) : null}

      {state.status === 'loading' ? (
        <SkeletonArea label="Loading communities…" testID="communities-loading">
          <ListSkeleton row="communitySelect" count={5} dividers="none" />
        </SkeletonArea>
      ) : state.status === 'error' ? (
        <ErrorState
          status="Couldn’t load"
          title="Communities didn’t load"
          description={state.error.message}
          onRetry={() => void reload()}
        />
      ) : state.communities.length === 0 ? (
        <EmptyState
          title="No communities yet"
          description="Communities are created by the VROAM team. None are available right now; check back later."
        />
      ) : (
        <View style={styles.list}>
          {state.communities.map(rowFor)}
          {state.nextCursor ? (
            <Button
              label="Show more communities"
              variant="secondary"
              loading={state.loadingMore}
              onPress={() => void loadMore()}
            />
          ) : null}
          {state.loadMoreError ? (
            <AppText variant="caption" color="danger" accessibilityLiveRegion="polite">
              {state.loadMoreError.message}
            </AppText>
          ) : null}
        </View>
      )}

      <AppText variant="caption" color="secondary">
        Restricted communities stay pending until approved. You can’t view or post rides there while
        you wait.
      </AppText>

      <ConfirmationSheet
        visible={leaving !== null}
        title={leaving ? `Leave ${leaving.name}?` : 'Leave community?'}
        message={
          leaving?.accessType === 'restricted'
            ? 'You’ll stop seeing rides shared with this community. To come back, you’ll need to request approval again.'
            : 'You’ll stop seeing rides shared with this community. You can join again at any time.'
        }
        confirmLabel="Leave community"
        confirmVariant="destructive"
        busy={leaveBusy}
        onConfirm={() => void confirmLeave()}
        onCancel={() => setLeaving(null)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { gap: spacing.sm },
});
