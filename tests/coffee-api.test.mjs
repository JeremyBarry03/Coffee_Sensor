import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createRecording, saveBluetoothSample, saveLiveSample } from '../src/services/coffee-api.ts';

const API_URL = 'https://coffee.example';
const brewName = 'Morning brew';
const liveReading = { device_id: 'sensor-1', reading_id: 42 };
const bluetoothCapture = {
  deviceId: 'sensor-1',
  receivedAt: '2026-11-30T14:00:00Z',
  reading: {
    is_simulated: false,
    sequence: 7,
    uptime_ms: 7000,
    temperature_c: 23.5,
    electrical_signal_mv: null,
    raw_adc: null,
    optical: { broadband_counts: 0, infrared_counts: null, gain: 25, integration_ms: 100 },
  },
};

function mockSaveResponse(context, status) {
  const previousApiUrl = process.env.EXPO_PUBLIC_API_URL;
  process.env.EXPO_PUBLIC_API_URL = API_URL;
  context.after(() => {
    if (previousApiUrl === undefined) delete process.env.EXPO_PUBLIC_API_URL;
    else process.env.EXPO_PUBLIC_API_URL = previousApiUrl;
  });
  return context.mock.method(globalThis, 'fetch', async () => new Response(null, { status }));
}

test('reports the same save conflict for USB and Bluetooth and preserves the demo error', async (context) => {
  const fetchMock = mockSaveResponse(context, 409);
  const { signal } = new AbortController();
  const conflict = { message: 'This reading is already in Brew history.' };

  await assert.rejects(saveLiveSample(liveReading, brewName, signal), conflict);
  await assert.rejects(saveBluetoothSample(bluetoothCapture, brewName, signal), conflict);
  await assert.rejects(createRecording(brewName, signal), { message: 'Coffee request failed (409).' });
  assert.deepEqual(fetchMock.mock.calls.map(({ arguments: [url] }) => new URL(url).pathname), [
    '/api/live/samples', '/api/bluetooth/samples', '/api/recordings',
  ]);
});

test('reports an expired reading only when the USB save returns 404', async (context) => {
  mockSaveResponse(context, 404);
  const { signal } = new AbortController();

  await assert.rejects(saveLiveSample(liveReading, brewName, signal), {
    message: 'This reading expired. Close this form and save a newer reading.',
  });
  await assert.rejects(saveBluetoothSample(bluetoothCapture, brewName, signal), {
    message: 'Coffee request failed (404).',
  });
});
