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

export function useBrewRequest<T>(
  load: LoadBrew<T> | null,
  { keepPreviousData = true } = {},
) {
  const [result, setResult] = useState<BrewRequest<T> | null>(null);
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision((value) => value + 1);
  const updateData = (update: (data: T) => T) => setResult((previous) =>
    previous?.load === load && previous.data !== null
      ? { ...previous, data: update(previous.data), error: null, loading: false }
      : previous,
  );

  useFocusEffect(
    useCallback(() => {
      if (!load) return;
      const controller = new AbortController();
      setResult((previous) => ({
        load,
        revision,
        data: keepPreviousData && previous?.load === load ? previous.data : null,
        error: null,
        loading: true,
      }));

      async function request(fetchBrew: LoadBrew<T>) {
        let data: T | null = null;
        let error: string | null = null;
        try {
          data = await fetchBrew(controller.signal);
        } catch (requestError) {
          error = requestError instanceof Error ? requestError.message : 'Could not load brew data.';
        }
        if (controller.signal.aborted) return;
        // A completed save supersedes any load that started before it.
        setResult((previous) =>
          previous?.load === fetchBrew && previous.revision === revision && previous.loading
            ? { ...previous, data: error === null ? data : previous.data, error, loading: false }
            : previous,
        );
      }

      void request(load);
      return () => controller.abort();
    }, [keepPreviousData, load, revision]),
  );

  const current = result?.load === load ? result : null;
  return {
    data: current?.data ?? null,
    error: current?.error ?? null,
    loading: load !== null && (current?.revision !== revision || current.loading),
    refresh,
    updateData,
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
