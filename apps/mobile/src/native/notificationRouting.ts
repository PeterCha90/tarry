import { useEffect } from 'react';
import { router, type Href } from 'expo-router';
import * as Notifications from 'expo-notifications';

/**
 * Maps a push payload (`content.data`, set by the `send-reminders` edge function) to a route.
 *   { target_type: 'todo',  target_id }  -> Todo tab, highlighting the item
 *   { target_type: 'event', target_id, start_at? } -> Calendar tab on that day
 *   { type: 'chat' } / anything else      -> Chat tab
 */
export function routeForNotificationData(data: unknown): Href {
  const d = (data ?? {}) as Record<string, unknown>;
  const type = typeof d.target_type === 'string' ? d.target_type : typeof d.type === 'string' ? d.type : '';
  const id = typeof d.target_id === 'string' ? d.target_id : undefined;
  if (type === 'todo') return { pathname: '/todo', params: id ? { highlight: id } : {} };
  if (type === 'event') {
    const startAt = typeof d.start_at === 'string' ? d.start_at.slice(0, 10) : undefined;
    return { pathname: '/calendar', params: { ...(id ? { highlight: id } : {}), ...(startAt ? { date: startAt } : {}) } };
  }
  return '/';
}

/** Routes notification taps, including the tap that cold-started the app. */
export function useNotificationRouting(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    const go = (response: Notifications.NotificationResponse) => {
      router.navigate(routeForNotificationData(response.notification.request.content.data));
    };
    const last = Notifications.getLastNotificationResponse();
    if (last) go(last);
    const sub = Notifications.addNotificationResponseReceivedListener(go);
    return () => sub.remove();
  }, [enabled]);
}
