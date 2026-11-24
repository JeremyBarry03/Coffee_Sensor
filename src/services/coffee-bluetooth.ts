import { isRunningInExpoGo } from 'expo';
import { Base64 } from 'js-base64';
import type { BleManager, Device, Subscription } from 'react-native-ble-plx';

import { createBluetoothReadingDecoder, type BluetoothReading } from './bluetooth-reading';

const SERVICE_UUID = '73797f04-c3e9-4d15-9596-e6a11ebbd81b';
const READING_UUID = '38462d42-7fc4-49bc-9eac-07f232672729';
const SCAN_TIMEOUT_MS = 12_000;
const CONNECT_TIMEOUT_MS = 10_000;

export type BluetoothPhase = 'preparing' | 'scanning' | 'connecting' | 'connected';

interface BluetoothCallbacks {
  onPhase: (phase: BluetoothPhase) => void;
  onReading: (reading: BluetoothReading, deviceId: string) => void;
}

type EventCleanup = () => void | Promise<void>;

function waitForEvent<T>(
  signal: AbortSignal,
  subscribe: (resolve: (value: T) => void, reject: (error: Error) => void) => EventCleanup,
  timeout?: { ms: number; message: string },
): Promise<T> {
  let cleanup: EventCleanup | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancel: (() => void) | undefined;

  return new Promise<T>((resolve, reject) => {
    cancel = () => reject(new Error('Bluetooth connection cancelled.'));
    if (signal.aborted) {
      cancel();
      return;
    }
    signal.addEventListener('abort', cancel, { once: true });
    if (timeout) timer = setTimeout(() => reject(new Error(timeout.message)), timeout.ms);
    cleanup = subscribe(resolve, reject);
  }).finally(async () => {
    clearTimeout(timer);
    if (cancel) signal.removeEventListener('abort', cancel);
    await cleanup?.();
  });
}

function scanForSensor(manager: BleManager, signal: AbortSignal): Promise<Device> {
  return waitForEvent<Device>(signal, (resolve, reject) => {
    const scanFailed = () => reject(new Error('Bluetooth scan failed. Check Bluetooth and try again.'));
    void manager.startDeviceScan([SERVICE_UUID], null, (error, device) => {
      if (error) scanFailed();
      else if (device && device.isConnectable !== false) resolve(device);
    }).catch(scanFailed);

    return () => manager.stopDeviceScan().catch(() => undefined);
  }, { ms: SCAN_TIMEOUT_MS, message: 'Coffee Sensor was not found. Check that the ESP32 is powered and nearby.' });
}

export async function watchCoffeeSensor(signal: AbortSignal, callbacks: BluetoothCallbacks): Promise<void> {
  if (isRunningInExpoGo()) {
    throw new Error('Direct Bluetooth needs a Brew development build or installed release. You can use the USB feed in Expo Go.');
  }
  if (signal.aborted) return;

  const { BleManager, State } = await import('react-native-ble-plx');
  if (signal.aborted) return;
  const manager = new BleManager();
  let deviceId: string | null = null;
  let cancellation: Promise<Device | undefined> | undefined;
  const cancelDevice = () => {
    if (deviceId) cancellation ??= manager.cancelDeviceConnection(deviceId).catch(() => undefined);
    return cancellation;
  };
  const cancelPendingConnection = () => { void cancelDevice(); };
  signal.addEventListener('abort', cancelPendingConnection, { once: true });

  try {
    await waitForEvent<void>(signal, (resolve, reject) => {
      const subscription = manager.onStateChange((state) => {
        switch (state) {
          case State.PoweredOn: resolve(); break;
          case State.PoweredOff: reject(new Error('Turn on Bluetooth and try again.')); break;
          case State.Unauthorized: reject(new Error('Allow Bluetooth for Brew in Settings and try again.')); break;
          case State.Unsupported: reject(new Error('This device does not support Bluetooth Low Energy.')); break;
        }
      }, true);
      return () => subscription.remove();
    }, { ms: CONNECT_TIMEOUT_MS, message: 'Bluetooth did not start. Check Bluetooth settings and try again.' });
    if (signal.aborted) return;

    callbacks.onPhase('scanning');
    const found = await scanForSensor(manager, signal);
    if (signal.aborted) return;

    callbacks.onPhase('connecting');
    deviceId = found.id;
    let connected: Device;
    try {
      connected = await manager.connectToDevice(deviceId, { timeout: CONNECT_TIMEOUT_MS });
      if (signal.aborted) return;
      await waitForEvent<void>(signal, (resolve, reject) => {
        void connected.discoverAllServicesAndCharacteristics().then(() => resolve(), reject);
        return () => undefined;
      }, { ms: CONNECT_TIMEOUT_MS, message: 'Bluetooth service discovery timed out.' });
    } catch {
      throw new Error('Could not connect to Coffee Sensor. Check that it is nearby and try again.');
    }
    if (signal.aborted) return;

    const receive = createBluetoothReadingDecoder((reading) => callbacks.onReading(reading, connected.id));
    await waitForEvent<void>(signal, (_resolve, reject) => {
      const disconnect = connected.onDisconnected(() => reject(new Error('Sensor disconnected. Tap Connect sensor to reconnect.')));
      let readings: Subscription;
      try {
        readings = connected.monitorCharacteristicForService(SERVICE_UUID, READING_UUID, (error, characteristic) => {
          if (signal.aborted) return;
          if (error) {
            reject(new Error('Bluetooth readings stopped. Tap Connect sensor to reconnect.'));
          } else if (characteristic?.value) {
            receive(Base64.decode(characteristic.value));
          }
        });
      } catch (error) {
        disconnect.remove();
        throw error;
      }
      callbacks.onPhase('connected');
      return () => {
        readings.remove();
        disconnect.remove();
      };
    });
  } finally {
    signal.removeEventListener('abort', cancelPendingConnection);
    await cancelDevice();
    await manager.destroy().catch(() => undefined);
  }
}
