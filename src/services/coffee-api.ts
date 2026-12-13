/** Requests and contracts for the coffee sensor API. */

import type { BluetoothCapture } from './bluetooth-reading';

export interface SampleIdentity {
  device_id: string;
  sample_id: string;
}

export interface Tds {
  fraction: number;
  source: 'dilution' | 'optical' | 'simulated';
}

export interface SampleSummary extends SampleIdentity {
  reading_count: number;
  latest_reading_id: number;
  display_name: string;
  recorded_at_utc: string | null;
  latest_processed_at_utc?: string;
  is_simulated: boolean;
  tds?: Tds | null;
}

export interface SampleReference extends SampleIdentity {
  reading_id?: number;
}

export interface PerfectCup {
  explanation?: string[];
  rated_count: number;
  required_ratings: number;
  method: 'highest_rated' | 'learned_temperature' | 'learned_preference' | null;
  source: (SampleIdentity & { reading_id: number }) | null;
}

export interface TemperaturePoint {
  elapsed_ms: number;
  temperature_c: number | null;
}

export interface SampleProfile extends SampleIdentity {
  display_name: string;
  reading_id: number;
  sequence: number;
  uptime_ms: number;
  processed_at_utc: string;
  recorded_at_utc: string | null;
  is_simulated: boolean;
  rating?: number | null;
  notes?: string;
  temperature_c: number | null;
  electrical_signal_mv: number | null;
  optical: {
    broadband_counts: number | null;
    infrared_counts: number | null;
    gain: number;
    integration_ms: number;
  };
  temperatures?: TemperaturePoint[];
  tds?: Tds | null;
}

export type BrewMeasurements = Pick<SampleProfile,
  'is_simulated' | 'temperature_c' | 'electrical_signal_mv' | 'optical' | 'tds'
> & Partial<Pick<SampleIdentity, 'device_id'>>;

export interface LiveReadings {
  latest: SampleProfile | null;
  fresh_for_ms: number;
}

class CoffeeApiError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`Coffee request failed (${status}).`);
    this.status = status;
  }
}

const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const REQUEST_TIMEOUT_MS = 15000;
const LIVE_REQUEST_TIMEOUT_MS = 5000;
const SAMPLE_LIST_LIMIT = 200;
export const MAX_SAMPLE_NAME_LENGTH = 80;
export const MAX_SAMPLE_NOTES_LENGTH = 2000;

function apiUrl(path: string): string {
  const baseUrl = process.env.EXPO_PUBLIC_API_URL?.trim().replace(/\/+$/, '');
  if (!baseUrl) throw new Error('The coffee server address has not been configured.');
  return `${baseUrl}${path}`;
}

async function requestJson<T>(
  path: string,
  signal: AbortSignal,
  options: RequestInit = {},
  timeoutMs = REQUEST_TIMEOUT_MS,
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
  }, timeoutMs);

  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    if (!response.ok) throw new CoffeeApiError(response.status);
    return await response.json();
  } catch (error) {
    if (timedOut) throw new Error('The coffee server took too long to respond.');
    if (error instanceof TypeError) {
      throw new Error('Could not reach the coffee server. Check your connection and try again.');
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

export async function deleteSample(
  { device_id, sample_id }: SampleIdentity, signal: AbortSignal,
): Promise<void> {
  const query = new URLSearchParams({ device_id, sample_id });
  await requestJson(`/api/samples?${query}`, signal, { method: 'DELETE' });
}

export function getPerfectCup(signal: AbortSignal): Promise<PerfectCup> {
  return requestJson('/api/perfect-cup', signal);
}

interface DemoBrew {
  gain: number;
  integration_ms: number;
  reading_id: number;
  sample_id: string;
  temperature_c: number;
  broadband_counts: number;
  infrared_counts: number;
  voltage_mv: number;
  rating: number;
}

export function getDemoCup(signal: AbortSignal): Promise<{ selection: PerfectCup; brews: DemoBrew[]; selected_tds: Tds | null }> {
  return requestJson('/api/perfect-cup/demo', signal);
}

export function getSampleProfile(sample: SampleReference, signal: AbortSignal): Promise<SampleProfile> {
  const query = new URLSearchParams({ device_id: sample.device_id, sample_id: sample.sample_id });
  if (sample.reading_id !== undefined) query.set('reading_id', String(sample.reading_id));
  return requestJson(`/api/samples/profile?${query}`, signal);
}

export function saveSampleRating(
  { device_id, sample_id }: SampleIdentity,
  rating: number,
  signal: AbortSignal,
): Promise<{ rating: number }> {
  const query = new URLSearchParams({ device_id, sample_id });
  return requestJson(`/api/samples/rating?${query}`, signal, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rating }),
  });
}

export function saveSampleNotes(
  { device_id, sample_id }: SampleIdentity,
  notes: string,
  signal: AbortSignal,
): Promise<{ notes: string }> {
  const query = new URLSearchParams({ device_id, sample_id });
  return requestJson(`/api/samples/notes?${query}`, signal, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ notes }),
  });
}

function postNamedSample<T extends { name: string }>(
  path: string,
  payload: T,
  signal: AbortSignal,
): Promise<SampleSummary> {
  return requestJson(path, signal, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...payload, name: payload.name.trim() }),
  });
}

async function postSensorSample<T extends { name: string }>(
  source: 'live' | 'bluetooth',
  payload: T,
  signal: AbortSignal,
): Promise<SampleSummary> {
  try {
    return await postNamedSample(`/api/${source}/samples`, payload, signal);
  } catch (error) {
    if (!(error instanceof CoffeeApiError)) throw error;
    if (error.status === HTTP_CONFLICT) {
      throw new Error('This reading is already in Brew history.');
    }
    if (source === 'live' && error.status === HTTP_NOT_FOUND) {
      throw new Error('This reading expired. Close this form and save a newer reading.');
    }
    throw error;
  }
}

export function createRecording(name: string, signal: AbortSignal): Promise<SampleSummary> {
  return postNamedSample('/api/recordings', { name }, signal);
}

export function getLiveReadings(signal: AbortSignal): Promise<LiveReadings> {
  return requestJson('/api/live', signal, {}, LIVE_REQUEST_TIMEOUT_MS);
}

export async function saveBluetoothSample(
  { deviceId, receivedAt, reading }: BluetoothCapture,
  name: string,
  signal: AbortSignal,
): Promise<SampleSummary> {
  return postSensorSample('bluetooth', {
    name,
    device_id: deviceId,
    received_at: receivedAt,
    reading: {
      sequence: reading.sequence,
      uptime_ms: reading.uptime_ms,
      temperature_c: reading.temperature_c,
      ...reading.optical,
      raw_adc: reading.raw_adc,
      voltage_mv: reading.electrical_signal_mv,
    },
  }, signal);
}

export async function saveLiveSample(
  { device_id, reading_id }: Pick<SampleProfile, 'device_id' | 'reading_id'>,
  name: string,
  signal: AbortSignal,
): Promise<SampleSummary> {
  return postSensorSample('live', { name, device_id, reading_id }, signal);
}
