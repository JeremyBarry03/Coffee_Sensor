import type { BrewMeasurements } from './coffee-api';

const MAX_LINE_LENGTH = 512;
const MAX_UINT32 = 0xffffffff;
const MAX_LIGHT_COUNTS = 65535;
const LIGHT_GAINS = [1, 25, 428, 9876];
const LIGHT_INTEGRATION_TIMES = [100, 200, 300, 400, 500, 600];

export interface BluetoothReading extends BrewMeasurements {
  is_simulated: false;
  sequence: number;
  uptime_ms: number;
  raw_adc: number | null;
}

export interface BluetoothCapture {
  deviceId: string;
  receivedAt: string;
  reading: BluetoothReading;
}

function unsignedInteger(value: unknown, maximum: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= maximum;
}

function lightCounts(value: unknown): value is number | null {
  return value === null || unsignedInteger(value, MAX_LIGHT_COUNTS);
}

function parseReading(line: string): BluetoothReading | null {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;

  const { sequence, uptime_ms, temperature_c, broadband_counts, infrared_counts, gain, integration_ms, raw_adc, voltage_mv } =
    value as Record<string, unknown>;
  if (
    !unsignedInteger(sequence, MAX_UINT32) || !unsignedInteger(uptime_ms, MAX_UINT32)
    || (temperature_c !== null && (typeof temperature_c !== 'number'
      || !Number.isFinite(temperature_c) || temperature_c < -55 || temperature_c > 125))
    || !lightCounts(broadband_counts) || !lightCounts(infrared_counts)
    || typeof gain !== 'number' || !LIGHT_GAINS.includes(gain)
    || typeof integration_ms !== 'number' || !LIGHT_INTEGRATION_TIMES.includes(integration_ms)
    || (raw_adc !== null && !unsignedInteger(raw_adc, MAX_UINT32))
    || (voltage_mv !== null && !unsignedInteger(voltage_mv, MAX_UINT32))
  ) return null;

  return {
    is_simulated: false,
    sequence,
    uptime_ms,
    raw_adc,
    temperature_c,
    electrical_signal_mv: voltage_mv,
    optical: { broadband_counts, infrared_counts, gain, integration_ms },
  };
}

export function createBluetoothReadingDecoder(onReading: (reading: BluetoothReading) => void) {
  let line = '';
  let discardLine = false;

  return (chunk: string) => {
    const segments = chunk.split('\n');
    for (const [index, segment] of segments.entries()) {
      if (!discardLine) {
        if (line.length + segment.length > MAX_LINE_LENGTH) {
          line = '';
          discardLine = true;
        } else {
          line += segment;
        }
      }

      if (index === segments.length - 1) break;
      const reading = discardLine ? null : parseReading(line);
      line = '';
      discardLine = false;
      if (reading) onReading(reading);
    }
  };
}
