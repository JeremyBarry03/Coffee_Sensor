import type { BrewMeasurements, SampleIdentity, SampleSummary } from '~/services/coffee-api';

const TEMPERATURE_DECIMAL = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const MEASUREMENT_NUMBER = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const LIGHT_PERCENT = new Intl.NumberFormat(undefined, { style: 'percent' });
const AXIS_PERCENT = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 });
// Saved Water sample from the December 2 calibration. Only apply this
// reference to readings from the same sensor at the same optical settings.
const WATER_LIGHT_REFERENCE = {
  deviceId: 'ble:F34176BB-9E6E-8A89-752C-BF00B96C7BEC',
  broadbandCounts: 236,
  gain: 25,
  integrationMs: 300,
};
const TDS_PERCENT = new Intl.NumberFormat(undefined, {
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
  key: 'temperature', label: 'Temperature', unit: '°F',
  value: (brew: BrewMeasurements) => brew.temperature_c === null ? null : toFahrenheit(brew.temperature_c),
} as const;

export const OPTICAL_MEASUREMENTS = [
  {
    key: 'tds', label: 'TDS',
    description: 'Dissolved solids by weight, estimated from the reference brew calibration.',
    value: (brew: BrewMeasurements) => brew.tds?.fraction ?? null,
    format: (value: number) => TDS_PERCENT.format(value),
    chartMaximum: 0.02,
  },
  {
    key: 'light', label: 'Light through brew',
    description: 'How much light passes through the brew compared with plain water.',
    value: lightFraction, format: (value: number) => LIGHT_PERCENT.format(value),
    chartMaximum: 1,
  },
] as const;

export const BREW_MEASUREMENTS = [...OPTICAL_MEASUREMENTS, TEMPERATURE_MEASUREMENT] as const;
export type BrewMetric = (typeof BREW_MEASUREMENTS)[number];

export const ELECTRICAL_MEASUREMENT = {
  key: 'electrical', label: 'Electrical signal', value: (brew: BrewMeasurements) => brew.electrical_signal_mv, unit: 'mV',
} as const;

export const OPTICAL_CHANNELS = [
  { key: 'broadband', label: 'Broadband', value: (brew: BrewMeasurements) => brew.optical.broadband_counts, unit: 'counts' },
  { key: 'infrared', label: 'Infrared', value: (brew: BrewMeasurements) => brew.optical.infrared_counts, unit: 'counts' },
] as const;

export const LIVE_BREW_MEASUREMENTS = [ELECTRICAL_MEASUREMENT, OPTICAL_MEASUREMENTS[1]] as const;

export const SENSOR_MEASUREMENTS = [ELECTRICAL_MEASUREMENT, ...OPTICAL_CHANNELS] as const;

export type Measurement = BrewMetric | (typeof SENSOR_MEASUREMENTS)[number];

export function metricAxisRange(metric: BrewMetric, values: readonly number[]): [number, number] {
  if (metric.key === 'temperature') {
    const temperatures = values.length ? values : [0];
    return [Math.floor(Math.min(...temperatures) - 0.5), Math.ceil(Math.max(...temperatures) + 0.5)];
  }
  return [0, Math.max(metric.chartMaximum, ...values)];
}

export function formatAxisTick(metric: BrewMetric, value: number): string {
  return metric.key === 'temperature' ? `${formatTemperatureValue(value)} ${metric.unit}` : AXIS_PERCENT.format(value);
}

function lightFraction(brew: BrewMeasurements): number | null {
  const { broadband_counts, gain, integration_ms } = brew.optical;
  if (broadband_counts === null) return null;
  // The demo generator uses a fictional water reference of 20,000 counts.
  if (brew.is_simulated) return broadband_counts / 20_000;
  if (
    brew.device_id?.toUpperCase() !== WATER_LIGHT_REFERENCE.deviceId.toUpperCase()
    || gain !== WATER_LIGHT_REFERENCE.gain
    || integration_ms !== WATER_LIGHT_REFERENCE.integrationMs
    || broadband_counts >= 65535
  ) return null;

  return broadband_counts / WATER_LIGHT_REFERENCE.broadbandCounts;
}

export function toFahrenheit(temperatureC: number): number {
  return temperatureC * 9 / 5 + 32;
}

export function formatTemperatureValue(temperatureF: number): string {
  return TEMPERATURE_DECIMAL.format(temperatureF);
}

export function formatMeasurement(brew: BrewMeasurements | null, measurement: Measurement): string {
  if (!brew) return '—';
  const value = measurement.value(brew);
  if (value === null) return 'Unavailable';
  if ('format' in measurement) {
    return measurement.format(value);
  }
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
    sample.tds && sample.tds.source !== 'simulated' ? `TDS ${TDS_PERCENT.format(sample.tds.fraction)}` : null,
  ].filter(Boolean).join(' · ');
}
