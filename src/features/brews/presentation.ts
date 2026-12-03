import type { BrewMeasurements, SampleIdentity, SampleSummary } from '~/services/coffee-api';

const TEMPERATURE_DECIMAL = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const MEASUREMENT_NUMBER = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const LIGHT_PERCENT = new Intl.NumberFormat(undefined, { style: 'percent' });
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
  key: 'temperature', label: 'Temperature', value: (brew: BrewMeasurements) => brew.temperature_c, unit: '°C',
} as const;

export const OPTICAL_MEASUREMENTS = [
  {
    key: 'tds', label: 'TDS', chartLabel: 'TDS',
    description: 'Dissolved solids by weight. Approximate values use the reference brew and its known dilution.',
    value: (brew: BrewMeasurements) => brew.tds?.fraction ?? null,
    format: (value: number) => TDS_PERCENT.format(value),
    chartMaximum: 0.02,
  },
  {
    key: 'light', label: 'Light through brew', chartLabel: 'Light through brew',
    description: 'How much light passes through the brew compared with plain water.',
    value: lightFraction, format: (value: number) => LIGHT_PERCENT.format(value),
    chartMaximum: 1,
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

export const LIVE_BREW_MEASUREMENTS = [ELECTRICAL_MEASUREMENT, OPTICAL_MEASUREMENTS[1]] as const;

export const SENSOR_MEASUREMENTS = [ELECTRICAL_MEASUREMENT, ...OPTICAL_CHANNELS] as const;

export type Measurement = (typeof BREW_MEASUREMENTS)[number] | (typeof SENSOR_MEASUREMENTS)[number];

function demoLightFraction(brew: BrewMeasurements): number | null {
  if (!brew.is_simulated) return null;
  const counts = brew.optical.broadband_counts;
  // The existing demo generator uses 20,000 counts as its upper limit.
  // Use that as a fictional water reference only for simulated samples.
  return counts === null ? null : counts / 20_000;
}

function lightFraction(brew: BrewMeasurements): number | null {
  if (brew.is_simulated) return demoLightFraction(brew);

  const { broadband_counts, gain, integration_ms } = brew.optical;
  if (
    brew.device_id?.toUpperCase() !== WATER_LIGHT_REFERENCE.deviceId.toUpperCase()
    || gain !== WATER_LIGHT_REFERENCE.gain
    || integration_ms !== WATER_LIGHT_REFERENCE.integrationMs
    || broadband_counts === null
    || broadband_counts >= 65535
  ) return null;

  return broadband_counts / WATER_LIGHT_REFERENCE.broadbandCounts;
}

function formatReferenceTds(value: number): string {
  return `≈${TDS_PERCENT.format(value)}`;
}

export function formatTemperatureValue(temperatureC: number): string {
  return TEMPERATURE_DECIMAL.format(temperatureC);
}

export function formatMeasurement(brew: BrewMeasurements | null, measurement: Measurement): string {
  if (!brew) return '—';
  const value = measurement.value(brew);
  if (value === null) return 'Unavailable';
  if (measurement.key === 'tds' && brew.tds?.source === 'dilution') return formatReferenceTds(value);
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
    sample.tds?.source === 'dilution' ? `TDS ${formatReferenceTds(sample.tds.fraction)}` : null,
  ].filter(Boolean).join(' · ');
}
