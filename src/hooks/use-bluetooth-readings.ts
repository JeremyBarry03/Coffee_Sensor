import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';

import { watchCoffeeSensor, type BluetoothPhase } from '~/services/coffee-bluetooth';
import type { BluetoothCapture } from '~/services/bluetooth-reading';
import type { TemperaturePoint } from '~/services/coffee-api';

const FRESH_FOR_MS = 10_000;
const MAX_TEMPERATURE_POINTS = 120;

interface ReadingWindow {
  capture: BluetoothCapture;
  temperatures: TemperaturePoint[];
}

export function useBluetoothReadings() {
  const active = useRef<AbortController | null>(null);
  const [phase, setPhase] = useState<BluetoothPhase | 'idle'>('idle');
  const [reading, setReading] = useState<ReadingWindow | null>(null);
  const [fresh, setFresh] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const disconnect = useCallback(() => { active.current?.abort(); }, []);
  useFocusEffect(useCallback(() => disconnect, [disconnect]));

  async function connect() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setPhase('preparing');
    setError(null);
    let freshnessTimer: ReturnType<typeof setTimeout> | undefined;

    try {
      await watchCoffeeSensor(controller.signal, {
        onPhase: setPhase,
        onReading(latest, deviceId) {
          const receivedAt = new Date().toISOString();
          setReading((previous) => {
            const last = previous?.capture.reading;
            const continued = previous && last && latest.sequence > last.sequence
              && latest.uptime_ms > last.uptime_ms
              && latest.uptime_ms - last.uptime_ms <= FRESH_FOR_MS;
            const point = { elapsed_ms: latest.uptime_ms, temperature_c: latest.temperature_c };
            const temperatures = continued ? [...previous.temperatures.slice(1 - MAX_TEMPERATURE_POINTS), point] : [point];
            return { capture: { deviceId, receivedAt, reading: latest }, temperatures };
          });
          clearTimeout(freshnessTimer);
          setFresh(true);
          freshnessTimer = setTimeout(() => setFresh(false), FRESH_FOR_MS);
        },
      });
    } catch (failure) {
      if (!controller.signal.aborted) {
        setError(failure instanceof Error ? failure.message : 'Could not connect to Coffee Sensor.');
      }
    } finally {
      clearTimeout(freshnessTimer);
      active.current = null;
      setPhase('idle');
      setReading(null);
      setFresh(false);
    }
  }

  const firstUptime = reading?.temperatures[0]?.elapsed_ms ?? 0;
  const temperatures = reading?.temperatures.map((point) => ({
    ...point,
    elapsed_ms: point.elapsed_ms - firstUptime,
  })) ?? [];

  return { phase, capture: reading?.capture ?? null, temperatures, fresh, error, connect, disconnect };
}
