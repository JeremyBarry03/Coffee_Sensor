import type { SampleIdentity, SampleProfile, SampleSummary } from '~/services/coffee-api';

const TEMPERATURE_DECIMAL = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const MEASUREMENT_NUMBER = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const BREW_DATE = new Intl.DateTimeFormat(undefined, {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
});
const BREW_TIME = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

export const MEASUREMENTS = [
  { key: 'temperature', label: 'Temperature', value: (brew: SampleProfile) => brew.temperature_c, unit: '°C' },
  { key: 'electrical', label: 'Electrical signal', value: (brew: SampleProfile) => brew.electrical_signal_mv, unit: 'mV' },
  { key: 'broadband', label: 'Broadband', value: (brew: SampleProfile) => brew.optical.broadband_counts, unit: 'counts' },
  { key: 'infrared', label: 'Infrared', value: (brew: SampleProfile) => brew.optical.infrared_counts, unit: 'counts' },
] as const;

export type Measurement = (typeof MEASUREMENTS)[number];

export function formatTemperatureValue(temperatureC: number): string {
  return TEMPERATURE_DECIMAL.format(temperatureC);
}

export function formatMeasurement(brew: SampleProfile | null, measurement: Measurement): string {
  if (!brew) return '—';
  const value = measurement.value(brew);
  if (value === null) return 'Unavailable';
  const number = measurement.key === 'temperature'
    ? formatTemperatureValue(value)
    : MEASUREMENT_NUMBER.format(value);
  return `${number} ${measurement.unit}`;
}

export function sampleKey(sample: SampleIdentity): string {
  return JSON.stringify([sample.device_id, sample.sample_id]);
}

export function formatBrewDate(timestamp: string | null | undefined): string | null {
  if (!timestamp) return null;
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? null : BREW_DATE.format(date);
}

export function formatReadingTime(timestamp: string): string {
  return BREW_TIME.format(new Date(timestamp));
}

export function sampleListCaption(sample: SampleSummary): string {
  const date = formatBrewDate(sample.recorded_at_utc ?? sample.latest_processed_at_utc);
  return [
    sample.is_simulated ? 'Simulated' : null,
    date && (sample.recorded_at_utc ? date : `Saved ${date}`),
  ].filter(Boolean).join(' · ');
}
