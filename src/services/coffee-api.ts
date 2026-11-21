/** Requests and contracts for the Python sample profile API. */

export interface SampleSummary {
  device_id: string;
  sample_id: string;
  reading_count: number;
  latest_reading_id: number;
  display_name: string;
  recorded_at_utc: string | null;
  is_simulated: boolean;
}

export interface SampleProfile {
  device_id: string;
  sample_id: string;
  display_name: string;
  reading_id: number;
  sequence: number;
  uptime_ms: number;
  processed_at_utc: string;
  recorded_at_utc: string | null;
  is_simulated: boolean;
  temperature_c: number | null;
  electrical_signal_mv: number | null;
  optical: {
    broadband_counts: number | null;
    infrared_counts: number | null;
    gain: number;
    integration_ms: number;
  };
}

const REQUEST_TIMEOUT_MS = 15000;
const SAMPLE_LIST_LIMIT = 200;
export const MAX_SAMPLE_NAME_LENGTH = 80;

function apiUrl(path: string): string {
  const baseUrl = process.env.EXPO_PUBLIC_API_URL?.trim().replace(/\/+$/, '');
  if (!baseUrl) throw new Error('The coffee server address has not been configured.');
  return `${baseUrl}${path}`;
}

function sampleQuery(sample: Pick<SampleSummary, 'device_id' | 'sample_id'>): URLSearchParams {
  return new URLSearchParams({ device_id: sample.device_id, sample_id: sample.sample_id });
}

async function requestJson<T>(
  path: string,
  signal: AbortSignal,
  options: RequestInit = {},
): Promise<T> {
  const url = apiUrl(path);
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal.addEventListener('abort', cancel);
  if (signal.aborted) cancel();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    if (!response.ok) throw new Error(`Coffee request failed (${response.status}).`);
    return await response.json();
  } catch (error) {
    if (timedOut) throw new Error('The coffee server took too long to respond. Try refreshing.');
    if (error instanceof TypeError) {
      throw new Error('Could not reach the coffee server. Check your connection and try refreshing.');
    }
    throw error;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', cancel);
  }
}

export function getSamples(signal: AbortSignal): Promise<SampleSummary[]> {
  return requestJson(`/api/samples?limit=${SAMPLE_LIST_LIMIT}`, signal);
}

export function getSampleProfile(sample: SampleSummary, signal: AbortSignal): Promise<SampleProfile> {
  return requestJson(`/api/samples/profile?${sampleQuery(sample)}`, signal);
}

export function createRecording(name: string, signal: AbortSignal): Promise<SampleSummary> {
  return requestJson('/api/recordings', signal, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: name.trim() }),
  });
}

