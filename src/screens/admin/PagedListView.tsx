import type { ReactNode } from 'react';
import { View } from 'react-native';

import {
  Button,
  Divider,
  EmptyState,
  ErrorState,
  InfoPanel,
  ListSkeleton,
  SkeletonArea,
} from '../../components';
import type { AdminError } from '../../features/admin/adminRepository';
import type { PagedListState } from '../../features/rides/usePagedList';

interface PagedListViewProps<T, C> {
  state: PagedListState<T, C, AdminError>;
  retry: () => void;
  loadMore: () => Promise<void>;
  loadingLabel: string;
  errorTitle: string;
  emptyTitle: string;
  emptyDescription: string;
  keyOf: (item: T) => string;
  renderItem: (item: T) => ReactNode;
  testID: string;
}

/** Loading, error, empty, rows and "Load more" for an admin list. */
export function PagedListView<T, C>({
  state,
  retry,
  loadMore,
  loadingLabel,
  errorTitle,
  emptyTitle,
  emptyDescription,
  keyOf,
  renderItem,
  testID,
}: PagedListViewProps<T, C>) {
  if (state.status === 'loading') {
    // Rows only: no action shapes, which would suggest admin actions on rows not loaded yet.
    return (
      <SkeletonArea label={loadingLabel} testID={`${testID}-loading`}>
        <ListSkeleton row="text" count={4} />
      </SkeletonArea>
    );
  }
  if (state.status === 'error') {
    return (
      <ErrorState
        status="Couldn’t load"
        title={errorTitle}
        description={state.error.message}
        onRetry={retry}
      />
    );
  }
  if (state.items.length === 0) {
    return (
      <EmptyState testID={`${testID}-empty`} title={emptyTitle} description={emptyDescription} />
    );
  }
  return (
    <>
      <View testID={testID}>
        {state.items.map((item, index) => (
          <View key={keyOf(item)}>
            {index > 0 ? <Divider /> : null}
            {renderItem(item)}
          </View>
        ))}
      </View>
      {state.notice ? (
        <InfoPanel tone="danger" live title="Couldn’t load more" message={state.notice.message} />
      ) : null}
      {state.nextCursor ? (
        <Button
          label="Load more"
          variant="secondary"
          loading={state.loadingMore}
          onPress={() => void loadMore()}
        />
      ) : null}
    </>
  );
}
