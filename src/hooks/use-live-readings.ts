import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { AppState } from 'react-native';

import { getLiveReadings, type SampleProfile } from '~/services/coffee-api';

const POLL_INTERVAL_MS = 2000;

export function useLiveReadings(enabled: boolean) {
  const [latest, setLatest] = useState<SampleProfile | null>(null);
  const [fresh, setFresh] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      if (!enabled) return;
      let session: AbortController | null = null;
      let pollTimer: ReturnType<typeof setTimeout> | undefined;
      let freshnessTimer: ReturnType<typeof setTimeout> | undefined;

      function pause() {
        session?.abort();
        session = null;
        clearTimeout(pollTimer);
        clearTimeout(freshnessTimer);
      }

      async function poll(controller: AbortController) {
        const startedAtMs = Date.now();
        try {
          const response = await getLiveReadings(controller.signal);
          if (controller.signal.aborted) return;

          const remainingMs = response.fresh_for_ms - (Date.now() - startedAtMs);
          clearTimeout(freshnessTimer);
          setLatest(response.latest);
          setError(null);
          setFresh(remainingMs > 0);
          if (remainingMs > 0) freshnessTimer = setTimeout(() => setFresh(false), remainingMs);
        } catch (requestError) {
          if (controller.signal.aborted) return;
          setFresh(false);
          setError(requestError instanceof Error ? requestError.message : 'Could not load sensor readings.');
        } finally {
          if (!controller.signal.aborted) {
            pollTimer = setTimeout(() => void poll(controller), POLL_INTERVAL_MS);
          }
        }
      }

      function resume() {
        if (session) return;
        setFresh(false);
        session = new AbortController();
        void poll(session);
      }

      const appState = AppState.addEventListener('change', (state) => {
        if (state === 'active') {
          resume();
        } else {
          pause();
          setFresh(false);
        }
      });
      if (AppState.currentState === 'active') resume();

      return () => {
        appState.remove();
        pause();
      };
    }, [enabled]),
  );

  return { latest, fresh, error };
}
