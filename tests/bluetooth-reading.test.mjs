import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createBluetoothReadingDecoder } from '../src/services/bluetooth-reading.ts';

const wireReading = {
  sequence: 0,
  uptime_ms: 1000,
  temperature_c: 23.5,
  broadband_counts: 0,
  infrared_counts: null,
  gain: 25,
  integration_ms: 100,
  raw_adc: null,
  voltage_mv: null,
};

test('reassembles a firmware reading across 20-byte notifications and CRLF', () => {
  const readings = [];
  const decode = createBluetoothReadingDecoder((reading) => readings.push(reading));
  const line = `${JSON.stringify(wireReading)}\r`;
  for (let offset = 0; offset < line.length; offset += 20) {
    decode(line.slice(offset, offset + 20));
  }
  assert.equal(readings.length, 0);
  decode('\n');
  assert.deepEqual(readings, [{
    is_simulated: false,
    sequence: 0,
    uptime_ms: 1000,
    raw_adc: null,
    temperature_c: 23.5,
    electrical_signal_mv: null,
    optical: { broadband_counts: 0, infrared_counts: null, gain: 25, integration_ms: 100 },
  }]);
});

test('recovers after joining mid-reading and after a malformed or oversized line', () => {
  const sequences = [];
  const decode = createBluetoothReadingDecoder(({ sequence }) => sequences.push(sequence));
  decode('"gain":25}\n');
  decode('x'.repeat(500));
  decode('x'.repeat(20));
  decode(`\n${JSON.stringify({ ...wireReading, temperature_c: 250 })}\n`);
  decode(`${JSON.stringify(wireReading)}\n${JSON.stringify({ ...wireReading, sequence: 1 })}\n`);
  assert.deepEqual(sequences, [0, 1]);
});
