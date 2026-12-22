import { useNavigation, type NavigationProp } from '@react-navigation/native';
import { useEffect } from 'react';

import { openNotificationTarget } from '../../navigation/openNotificationTarget';
import type { RootStackParamList } from '../../navigation/types';
import { notificationTarget } from '../rides/notifications';
import { useRidesRepository } from '../rides/RidesProvider';
import { usePush } from './PushProvider';

/**
 * Opens a tapped push once the signed-in app is showing (mounted by the main tabs, so it
 * runs after sign-in and setup). Marking it read doubles as the ownership check: a push
 * meant for another account that used this phone is not opened. Network failures still
 * open the screen, which checks access itself.
 */
export function useOpenPendingPushTap(): void {
  const navigation = useNavigation<NavigationProp<RootStackParamList>>();
  const repository = useRidesRepository();
  const { pendingTap, clearPendingTap, noteInboxChanged } = usePush();

  useEffect(() => {
    if (!pendingTap) return;
    clearPendingTap();
    void (async () => {
      const marked = await repository.markNotificationRead(pendingTap.notificationId);
      if (!marked.ok && marked.error.kind === 'notificationNotFound') return;
      noteInboxChanged();
      const target = notificationTarget(pendingTap);
      if (target) openNotificationTarget(navigation, target);
      else navigation.navigate('Notifications');
    })();
  }, [pendingTap, clearPendingTap, noteInboxChanged, repository, navigation]);
}
