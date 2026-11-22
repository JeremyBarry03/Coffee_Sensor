import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';

import { getSampleProfile, type SampleReference } from '~/services/coffee-api';

type LoadBrew<T> = (signal: AbortSignal) => Promise<T>;

interface BrewRequest<T> {
  load: LoadBrew<T>;
  revision: number;
  data: T | null;
  error: string | null;
  loading: boolean;
}

export function useBrewRequest<T>(load: LoadBrew<T> | null) {
  const [result, setResult] = useState<BrewRequest<T> | null>(null);
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision((value) => value + 1);

  useFocusEffect(
    useCallback(() => {
      if (!load) return;
      const controller = new AbortController();
      setResult((previous) => ({
        load,
        revision,
        data: previous?.load === load ? previous.data : null,
        error: null,
        loading: true,
      }));

      async function request(fetchBrew: LoadBrew<T>) {
        try {
          const data = await fetchBrew(controller.signal);
          if (!controller.signal.aborted) {
            setResult({ load: fetchBrew, revision, data, error: null, loading: false });
          }
        } catch (error) {
          if (!controller.signal.aborted) {
            setResult((previous) => ({
              load: fetchBrew,
              revision,
              data: previous?.load === fetchBrew ? previous.data : null,
              error: error instanceof Error ? error.message : 'Could not load brew data.',
              loading: false,
            }));
          }
        }
      }

      void request(load);
      return () => controller.abort();
    }, [load, revision]),
  );

  const current = result?.load === load ? result : null;
  return {
    data: current?.data ?? null,
    error: current?.error ?? null,
    loading: load !== null && (current?.revision !== revision || current.loading),
    refresh,
  };
}

export function useSampleProfile(sample: SampleReference | null) {
  const deviceId = sample?.device_id;
  const sampleId = sample?.sample_id;
  const readingId = sample?.reading_id;
  const load = useMemo(() => {
    if (deviceId === undefined || sampleId === undefined) return null;
    const reference = { device_id: deviceId, sample_id: sampleId, reading_id: readingId };
    return (signal: AbortSignal) => getSampleProfile(reference, signal);
  }, [deviceId, sampleId, readingId]);
  return useBrewRequest(load);
}
