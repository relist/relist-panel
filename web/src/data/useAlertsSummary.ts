import useSWR from 'swr';

import { api } from './api';

/** The bell's number: how many Alerts are open, and the channels that could not be reached. */
export function useAlertsSummary(enabled: boolean) {
  return useSWR(enabled ? '/api/alerts/summary' : null, () => api.alertsSummary(), {
    errorRetryCount: 1,
    refreshInterval: 30_000,
  });
}
