import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  formatMeasurement,
  LIVE_BREW_MEASUREMENTS,
  OPTICAL_CHANNELS,
  OPTICAL_MEASUREMENTS,
  sampleListCaption,
  TEMPERATURE_MEASUREMENT,
} from '../src/features/brews/presentation.ts';

const referenceReading = {
  device_id: 'ble:F34176BB-9E6E-8A89-752C-BF00B96C7BEC',
  is_simulated: false,
  temperature_c: 30.5,
  electrical_signal_mv: 1421,
  optical: { broadband_counts: 125, infrared_counts: 52, gain: 25, integration_ms: 300 },
};

const tdsPercent = new Intl.NumberFormat(undefined, {
  style: 'percent',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

test('displays saved Celsius temperatures in Fahrenheit, including zero and missing readings', () => {
  const decimal = new Intl.NumberFormat(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  for (const [temperatureC, expectedF] of [[30.5, 86.9], [0, 32], [-40, -40]]) {
    const brew = { ...referenceReading, temperature_c: temperatureC };
    assert.equal(TEMPERATURE_MEASUREMENT.value(brew), expectedF);
    assert.equal(formatMeasurement(brew, TEMPERATURE_MEASUREMENT), `${decimal.format(expectedF)} °F`);
  }
  const missing = { ...referenceReading, temperature_c: null };
  assert.equal(TEMPERATURE_MEASUREMENT.value(missing), null);
  assert.equal(formatMeasurement(missing, TEMPERATURE_MEASUREMENT), 'Unavailable');
});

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

test('shows the measured voltage and water-relative light on Live', () => {
  const percent = new Intl.NumberFormat(undefined, { style: 'percent' });

  assert.deepEqual(
    LIVE_BREW_MEASUREMENTS.map((measurement) => formatMeasurement(referenceReading, measurement)),
    [`${(1421).toLocaleString()} mV`, percent.format(125 / 236)],
  );
  assert.equal(
    formatMeasurement({ ...referenceReading, device_id: referenceReading.device_id.toLowerCase() }, OPTICAL_MEASUREMENTS[1]),
    percent.format(125 / 236),
  );
});

test('uses the water baseline only for matching, usable readings', () => {
  const light = OPTICAL_MEASUREMENTS[1];

  assert.equal(light.value({ ...referenceReading, device_id: 'other-sensor' }), null);
  assert.equal(light.value({ ...referenceReading, device_id: undefined }), null);
  for (const optical of [
    { gain: 1 },
    { integration_ms: 100 },
    { broadband_counts: null },
    { broadband_counts: 65535 },
  ]) {
    assert.equal(light.value({ ...referenceReading, optical: { ...referenceReading.optical, ...optical } }), null);
  }
  for (const [counts, ratio] of [[0, 0], [74, 74 / 236], [236, 1], [300, 300 / 236]]) {
    assert.equal(light.value({
      ...referenceReading, optical: { ...referenceReading.optical, broadband_counts: counts },
    }), ratio);
  }
});

test('does not present live sensor values as TDS and retains demo metrics', () => {
  const [tds, light] = OPTICAL_MEASUREMENTS;
  const demo = {
    ...referenceReading,
    is_simulated: true,
    optical: { ...referenceReading.optical, broadband_counts: 10000 },
    tds: { fraction: 0.013, source: 'simulated' },
  };

  assert.equal(tds.value(referenceReading), null);
  assert.equal(light.value(demo), 0.5);
  assert.equal(formatMeasurement(demo, tds), tdsPercent.format(0.013));
});

test('shows dilution and optical TDS in details and History, including zero', () => {
  const [tds] = OPTICAL_MEASUREMENTS;

  assert.equal(tds.label, 'TDS');
  for (const [fraction, source] of [[0.0125, 'dilution'], [0.00625, 'dilution'], [0, 'dilution'], [0.0042, 'optical']]) {
    const profile = {
      ...referenceReading,
      recorded_at_utc: null,
      tds: { fraction, source },
    };
    const value = tdsPercent.format(fraction);

    assert.equal(formatMeasurement(profile, tds), value);
    assert.equal(sampleListCaption(profile), `TDS ${value}`);
  }
});

test('shows TDS as unavailable when the API has no estimate', () => {
  const [tds] = OPTICAL_MEASUREMENTS;
  const otherBrew = {
    ...referenceReading,
    sample_id: 'other-brew',
    display_name: 'Caf coffee 100%',
    recorded_at_utc: null,
  };
  assert.equal(formatMeasurement(otherBrew, tds), 'Unavailable');
  assert.equal(sampleListCaption(otherBrew), '');
  assert.equal(formatMeasurement({ ...otherBrew, tds: null }, tds), 'Unavailable');
});
