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
  refreshing: boolean;
}

export function useBrewRequest<T>(
  load: LoadBrew<T> | null,
  { keepPreviousData = true, keepPreviousDataOnLoadChange = false } = {},
) {
  const [result, setResult] = useState<BrewRequest<T> | null>(null);
  const [{ revision, showRefreshIndicator }, setRefreshRequest] = useState({ revision: 0, showRefreshIndicator: false });
  const refresh = (mode?: 'background') => setRefreshRequest((previous) => ({
    revision: previous.revision + 1,
    showRefreshIndicator: mode !== 'background',
  }));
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
        data: keepPreviousData && (previous?.load === load || keepPreviousDataOnLoadChange)
          ? previous?.data ?? null : null,
        error: null,
        loading: true,
        refreshing: showRefreshIndicator && previous?.revision !== revision,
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
    }, [keepPreviousData, keepPreviousDataOnLoadChange, load, revision, showRefreshIndicator]),
  );

  const current = result?.load === load ? result : null;
  const loading = load !== null && (current?.revision !== revision || current.loading);
  return {
    data: (keepPreviousData && keepPreviousDataOnLoadChange ? result?.data : current?.data) ?? null,
    error: current?.error ?? null,
    loading,
    refreshing: loading && (current?.revision === revision ? current.refreshing : showRefreshIndicator),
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
