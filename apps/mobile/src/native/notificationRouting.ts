import { useEffect, useState } from 'react';
import { router, type Href } from 'expo-router';
import * as Notifications from 'expo-notifications';

/**
 * Maps a push payload (`content.data`, set by the `send-reminders` edge function) to a route.
 *   { target_type: 'todo',  target_id }  -> Todo tab, highlighting the item
 *   { target_type: 'event', target_id, start_at? } -> Calendar tab on that day
 *   { type: 'chat' } / anything else      -> Chat tab, or Todo when AI is off
 */
export function routeForNotificationData(data: unknown, aiEnabled: boolean): Href {
  const d = (data ?? {}) as Record<string, unknown>;
  const type = typeof d.target_type === 'string' ? d.target_type : typeof d.type === 'string' ? d.type : '';
  const id = typeof d.target_id === 'string' ? d.target_id : undefined;
  if (type === 'todo') return { pathname: '/todo', params: id ? { highlight: id } : {} };
  if (type === 'event') {
    const startAt = typeof d.start_at === 'string' ? d.start_at.slice(0, 10) : undefined;
    return { pathname: '/calendar', params: { ...(id ? { highlight: id } : {}), ...(startAt ? { date: startAt } : {}) } };
  }
  return aiEnabled ? '/' : '/todo';
}

/** Routes notification taps, including the tap that cold-started the app. A tap waits until `aiEnabled` is known. */
export function useNotificationRouting(enabled: boolean, aiEnabled: boolean | null): void {
  const [tap, setTap] = useState<Notifications.NotificationResponse | null>(null);

  useEffect(() => {
    if (!enabled) return;
    // the system keeps handing back the last tap until it is cleared: take each one once, or it is routed again at
    // the next sign-in, whoever that is
    const take = (response: Notifications.NotificationResponse) => {
      Notifications.clearLastNotificationResponse();
      setTap(response);
    };
    const last = Notifications.getLastNotificationResponse();
    if (last) take(last);
    const sub = Notifications.addNotificationResponseReceivedListener(take);
    return () => {
      sub.remove();
      setTap(null);
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled || !tap || aiEnabled === null) return;
    setTap(null);
    router.navigate(routeForNotificationData(tap.notification.request.content.data, aiEnabled));
  }, [enabled, aiEnabled, tap]);
}
