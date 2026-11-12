#include "bluetooth.h"

#include <Arduino.h>
#include <BLE2902.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <algorithm>

namespace {
constexpr char DEVICE_NAME[] = "Coffee Sensor";
constexpr char SERVICE_UUID[] = "73797f04-c3e9-4d15-9596-e6a11ebbd81b";
constexpr char READING_UUID[] = "38462d42-7fc4-49bc-9eac-07f232672729";
// The default 23-byte ATT MTU leaves 20 bytes for each notification's value.
constexpr size_t NOTIFICATION_BYTES = 20;
constexpr unsigned long NOTIFICATION_INTERVAL_MS = 10;

BLEServer *server = nullptr;
BLECharacteristic *readingCharacteristic = nullptr;
}

void startBluetooth() {
    BLEDevice::init(DEVICE_NAME);
    if (!BLEDevice::getInitialized()) {
        Serial.println("# Bluetooth initialization failed.");
        return;
    }

    server = BLEDevice::createServer();
    BLEService *service = server->createService(SERVICE_UUID);
    readingCharacteristic = service->createCharacteristic(
        READING_UUID, BLECharacteristic::PROPERTY_NOTIFY
    );
#if defined(CONFIG_BLUEDROID_ENABLED)
    // NimBLE adds the subscription descriptor for notify characteristics.
    readingCharacteristic->addDescriptor(new BLE2902());
#endif
    service->start();

    server->advertiseOnDisconnect(true);
    BLEAdvertising *advertising = BLEDevice::getAdvertising();
    advertising->addServiceUUID(SERVICE_UUID);
    advertising->setScanResponse(true);
    BLEDevice::startAdvertising();
}

void publishReading(const char *reading, size_t length) {
    if (readingCharacteristic == nullptr) {
        return;
    }

    const auto *bytes = reinterpret_cast<const uint8_t *>(reading);
    size_t offset = 0;
    while (offset < length && server->getConnectedCount() != 0) {
        const size_t chunkLength = std::min(NOTIFICATION_BYTES, length - offset);
        readingCharacteristic->setValue(bytes + offset, chunkLength);
        readingCharacteristic->notify();
        offset += chunkLength;
        if (offset < length) {
            delay(NOTIFICATION_INTERVAL_MS);
        }
    }
}
