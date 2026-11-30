import assert from 'node:assert/strict';
import { test } from 'node:test';

import { formatMeasurement, OPTICAL_CHANNELS } from '../src/features/brews/presentation.ts';

test('formats zero optical counts and missing counts differently', () => {
  const brew = {
    is_simulated: false,
    temperature_c: null,
    electrical_signal_mv: null,
    optical: { broadband_counts: 0, infrared_counts: null, gain: 25, integration_ms: 100 },
  };

  assert.deepEqual(
    OPTICAL_CHANNELS.map((channel) => formatMeasurement(brew, channel)),
    [`${(0).toLocaleString()} counts`, 'Unavailable'],
  );
});
