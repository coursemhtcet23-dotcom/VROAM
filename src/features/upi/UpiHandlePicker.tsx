import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, SearchField } from '../../components';
import { colors, elevation, radius, sizes, spacing } from '../../theme';
import type { UpiHandle } from './upiHandles';
import { filterUpiHandles, normalizeOtherHandle, type HandleChoice } from './upiId';

export interface UpiHandlePickerProps {
  visible: boolean;
  choice: HandleChoice;
  /** `otherPrefill` is the search text when nothing matched, to start the "Other" field. */
  onSelect: (choice: HandleChoice, otherPrefill?: string) => void;
  onClose: () => void;
}

const describe = (entry: UpiHandle) => (entry.bank ? `${entry.app} · ${entry.bank}` : entry.app);

function Option({
  title,
  caption,
  selected,
  onPress,
  testID,
}: {
  title: string;
  caption: string;
  selected: boolean;
  onPress: () => void;
  testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      accessibilityLabel={`${title}, ${caption}`}
      onPress={onPress}
      style={({ pressed }) => [styles.option, pressed && styles.pressed]}
    >
      <View style={styles.optionText}>
        <AppText variant="label">{title}</AppText>
        <AppText variant="caption" color="secondary">
          {caption}
        </AppText>
      </View>
      {selected ? <Ionicons name="checkmark" size={sizes.listIcon} color={colors.primary} /> : null}
    </Pressable>
  );
}

/**
 * Searchable list of UPI handles for the UPI ID input. Featured apps come first; "Other" is
 * always offered, including when the search matches nothing.
 */
export function UpiHandlePicker({ visible, choice, onSelect, onClose }: UpiHandlePickerProps) {
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState('');
  const matches = filterUpiHandles(query);
  const searching = query.trim().length > 0;
  const featured = matches.filter((entry) => entry.featured);
  const rest = matches.filter((entry) => !entry.featured);

  const close = () => {
    setQuery('');
    onClose();
  };
  const select = (next: HandleChoice, otherPrefill?: string) => {
    setQuery('');
    onSelect(next, otherPrefill);
  };

  const renderGroup = (title: string, entries: readonly UpiHandle[]) =>
    entries.length ? (
      <View>
        {searching ? null : (
          <AppText variant="subtitleStrong" color="secondary" style={styles.groupTitle}>
            {title}
          </AppText>
        )}
        {entries.map((entry) => (
          <Option
            key={entry.handle}
            testID={`upi-handle-${entry.handle}`}
            title={`@${entry.handle}`}
            caption={describe(entry)}
            selected={choice.kind === 'listed' && choice.handle === entry.handle}
            onPress={() => select({ kind: 'listed', handle: entry.handle })}
          />
        ))}
      </View>
    ) : null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={close}
      statusBarTranslucent
      navigationBarTranslucent
    >
      <KeyboardAvoidingView
        style={styles.root}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={close}
          accessibilityRole="button"
          accessibilityLabel="Close the handle list"
        />
        <View
          style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, spacing.xl) }]}
          accessibilityViewIsModal
          testID="upi-handle-picker"
        >
          <View style={styles.header}>
            <AppText variant="section" accessibilityRole="header" style={styles.headerTitle}>
              Choose your UPI handle
            </AppText>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close"
              onPress={close}
              hitSlop={spacing.lg}
            >
              <Ionicons name="close" size={sizes.tabIcon} color={colors.textPrimary} />
            </Pressable>
          </View>
          <AppText variant="caption" color="secondary">
            The handle is the part after @ in your UPI ID. You can find it in your UPI app.
          </AppText>
          <View style={styles.search}>
            <SearchField
              label="Search by handle, app or bank"
              placeholder="Search handle, app or bank"
              value={query}
              onChangeText={setQuery}
              autoCapitalize="none"
            />
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" style={styles.list}>
            {renderGroup('Popular apps', featured)}
            {renderGroup('More apps and banks', rest)}
            {searching && matches.length === 0 ? (
              <AppText
                variant="subtitle"
                color="secondary"
                style={styles.empty}
                accessibilityLiveRegion="polite"
                testID="upi-handle-no-match"
              >
                {`No listed handle matches “${query.trim()}”. Choose Other to type it.`}
              </AppText>
            ) : null}
            <Option
              testID="upi-handle-other"
              title="Other"
              caption="My handle isn’t listed. I’ll type it."
              selected={choice.kind === 'other'}
              onPress={() =>
                select(
                  { kind: 'other' },
                  searching && matches.length === 0 ? normalizeOtherHandle(query) : undefined,
                )
              }
            />
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.overlay },
  sheet: {
    maxHeight: '88%',
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    paddingHorizontal: spacing.gutter,
    paddingTop: spacing.xxl,
    gap: spacing.md,
    ...elevation.sheet,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  headerTitle: { flex: 1 },
  search: { flexDirection: 'row' },
  list: { flexGrow: 0 },
  groupTitle: { marginTop: spacing.lg, marginBottom: spacing.xs },
  empty: { marginTop: spacing.lg },
  option: {
    minHeight: sizes.minTouchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    paddingVertical: spacing.md,
  },
  optionText: { flex: 1, gap: spacing.xxs },
  pressed: { backgroundColor: colors.surfaceMuted },
});
