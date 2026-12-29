import useSWR from 'swr';

import { api } from './api';

/** The Notification channels, shared by the two cards that show them. */
export function useNotificationChannels() {
  return useSWR('/api/notification-channels', () => api.listNotificationChannels());
}
