import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { spacing } from '../theme';
import { AppText } from './AppText';
import { Button } from './Button';
import { StatusPill, type StatusTone } from './StatusPill';

export interface StateMessageProps {
  title: string;
  description?: string;
  pill?: { label: string; tone?: StatusTone };
  /** Optional recovery or next-step action. */
  action?: { label: string; onPress: () => void };
  children?: ReactNode;
  testID?: string;
}

/**
 * Pill + 24pt title + supporting copy, the heading pattern shared by the empty, error and
 * confirmation frames (e.g. 14:13 sign-in failed, 14:17 no results).
 */
export function StateMessage({
  title,
  description,
  pill,
  action,
  children,
  testID,
}: StateMessageProps) {
  return (
    <View style={styles.container} testID={testID}>
      <View style={styles.heading}>
        {pill ? <StatusPill label={pill.label} tone={pill.tone} /> : null}
        <AppText variant="title" accessibilityRole="header">
          {title}
        </AppText>
        {description ? (
          <AppText variant="body" color="secondary">
            {description}
          </AppText>
        ) : null}
      </View>
      {children}
      {action ? <Button label={action.label} onPress={action.onPress} variant="secondary" /> : null}
    </View>
  );
}

export type EmptyStateProps = Omit<StateMessageProps, 'pill'>;

export function EmptyState(props: EmptyStateProps) {
  return <StateMessage {...props} />;
}

export interface ErrorStateProps extends Omit<StateMessageProps, 'pill' | 'action'> {
  /** Short label for the pill, e.g. "Sign-in failed". */
  status: string;
  onRetry?: () => void;
  retryLabel?: string;
}

export function ErrorState({
  status,
  onRetry,
  retryLabel = 'Try again',
  ...rest
}: ErrorStateProps) {
  return (
    <StateMessage
      {...rest}
      pill={{ label: status, tone: 'danger' }}
      action={onRetry ? { label: retryLabel, onPress: onRetry } : undefined}
    />
  );
}

const styles = StyleSheet.create({
  container: { gap: spacing.section, alignSelf: 'stretch' },
  heading: { gap: spacing.lg },
});
