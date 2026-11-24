import type { BrewMeasurements, SampleIdentity, SampleSummary } from '~/services/coffee-api';

const TEMPERATURE_DECIMAL = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const MEASUREMENT_NUMBER = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const LIGHT_PERCENT = new Intl.NumberFormat(undefined, { style: 'percent' });
const STRENGTH_PERCENT = new Intl.NumberFormat(undefined, {
  style: 'percent',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const BREW_DATE = new Intl.DateTimeFormat(undefined, {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
});
const BREW_TIME = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

export const TEMPERATURE_MEASUREMENT = {
  key: 'temperature', label: 'Temperature', value: (brew: BrewMeasurements) => brew.temperature_c, unit: '°C',
} as const;

export const OPTICAL_MEASUREMENTS = [
  {
    key: 'strength', label: 'Brew strength', chartLabel: 'Strength',
    description: 'Grams of dissolved coffee per 100 g of brew.',
    value: demoStrengthFraction, format: (value: number) => `${STRENGTH_PERCENT.format(value)} TDS`,
    setup: 'Calibrate to estimate', chartMaximum: 0.02,
  },
  {
    key: 'light', label: 'Light through brew', chartLabel: 'Light through brew',
    description: 'How much light passes through the brew compared with plain water.',
    value: demoLightFraction, format: (value: number) => LIGHT_PERCENT.format(value),
    setup: 'Measure plain water', chartMaximum: 1,
  },
] as const;

export const BREW_MEASUREMENTS = [...OPTICAL_MEASUREMENTS, TEMPERATURE_MEASUREMENT] as const;

export const ELECTRICAL_MEASUREMENT = {
  key: 'electrical', label: 'Electrical signal', value: (brew: BrewMeasurements) => brew.electrical_signal_mv, unit: 'mV',
} as const;

export const OPTICAL_CHANNELS = [
  { key: 'broadband', label: 'Broadband', value: (brew: BrewMeasurements) => brew.optical.broadband_counts, unit: 'counts' },
  { key: 'infrared', label: 'Infrared', value: (brew: BrewMeasurements) => brew.optical.infrared_counts, unit: 'counts' },
] as const;

export const SENSOR_MEASUREMENTS = [ELECTRICAL_MEASUREMENT, ...OPTICAL_CHANNELS] as const;

export type Measurement = (typeof BREW_MEASUREMENTS)[number] | (typeof SENSOR_MEASUREMENTS)[number];

function demoLightFraction(brew: BrewMeasurements): number | null {
  if (!brew.is_simulated) return null;
  const counts = brew.optical.broadband_counts;
  // The existing demo generator uses 20,000 counts as its upper limit.
  // Use that as a fictional water reference only for simulated samples.
  return counts === null ? null : counts / 20_000;
}

function demoStrengthFraction(brew: BrewMeasurements): number | null {
  const light = demoLightFraction(brew);
  // Preview values from 1.00% to 1.60% TDS, using a fictional relationship.
  return light === null ? null : 0.01 + (1 - light) * 0.006;
}

export function formatTemperatureValue(temperatureC: number): string {
  return TEMPERATURE_DECIMAL.format(temperatureC);
}

export function formatMeasurement(brew: BrewMeasurements | null, measurement: Measurement): string {
  if (!brew) return '—';
  const value = measurement.value(brew);
  if ('format' in measurement) {
    if (value !== null) return measurement.format(value);
    return brew.is_simulated ? 'Unavailable' : measurement.setup;
  }
  if (value === null) return 'Unavailable';
  const number = measurement.key === 'temperature'
    ? formatTemperatureValue(value)
    : MEASUREMENT_NUMBER.format(value);
  return `${number} ${measurement.unit}`;
}

export function brewDetailHref(sample: SampleIdentity, readingId: number) {
  return {
    pathname: '/brew',
    params: { deviceId: sample.device_id, sampleId: sample.sample_id, readingId: String(readingId) },
  } as const;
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
