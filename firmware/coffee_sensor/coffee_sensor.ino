// ESP32 core 3.3.2; Arduino libraries: Adafruit TSL2591 1.4.5,
// Adafruit Unified Sensor 1.1.15, Adafruit BusIO 1.17.4,
// DallasTemperature 4.0.5, OneWire 2.3.8.
// Output: JSON Lines over USB serial and Bluetooth Low Energy.
// DS18B20: https://www.analog.com/en/products/ds18b20.html
// TSL2591: https://github.com/adafruit/Adafruit_TSL2591_Library
// SEN0244: https://wiki.dfrobot.com/sen0244/docs/20305
// Use an externally powered DS18B20 with a data-line pull-up to 3.3 V.
#include <Arduino.h>
#include <Adafruit_TSL2591.h>
#include <DallasTemperature.h>
#include <OneWire.h>
#include <StreamString.h>
#include <Wire.h>
#include <math.h>

#include "bluetooth.h"

#if !defined(CONFIG_IDF_TARGET_ESP32C3)
#error "Select an ESP32-C3 board for this sketch."
#endif

// Set these to your board's GPIO numbers once the wiring is decided.
constexpr int TEMPERATURE_DATA_PIN = -1;
constexpr int LIGHT_SDA_PIN = -1;
constexpr int LIGHT_SCL_PIN = -1;
constexpr int TDS_ANALOG_PIN = -1;
constexpr unsigned long SERIAL_BAUD = 115200;
constexpr unsigned long PAUSE_BETWEEN_READINGS_MS = 1000;
constexpr uint8_t TEMPERATURE_RESOLUTION_BITS = 12;
constexpr uint8_t ADC_RESOLUTION_BITS = 12;
constexpr float MIN_TEMPERATURE_C = -55.0f;
constexpr float MAX_TEMPERATURE_C = 125.0f;
constexpr float TDS_MAX_SAMPLE_TEMPERATURE_C = 55.0f;
constexpr uint16_t LIGHT_GAIN_MULTIPLIER = 25;
constexpr uint16_t LIGHT_INTEGRATION_MS = 100;
constexpr size_t READING_BUFFER_BYTES = 256;

OneWire temperatureBus;
DallasTemperature temperatureSensor(&temperatureBus);
DeviceAddress temperatureAddress{};
Adafruit_TSL2591 lightSensor;
bool sensorsReady = false;
uint32_t sequence = 0;

bool pinsConfigured() {
    const int pins[] = {
        TEMPERATURE_DATA_PIN, LIGHT_SDA_PIN, LIGHT_SCL_PIN, TDS_ANALOG_PIN
    };
    constexpr size_t PIN_COUNT = sizeof(pins) / sizeof(pins[0]);
    for (size_t index = 0; index < PIN_COUNT; ++index) {
        if (pins[index] < 0 || !digitalPinCanOutput(pins[index])) {
            return false;
        }
        for (size_t previous = 0; previous < index; ++previous) {
            if (pins[index] == pins[previous]) {
                return false;
            }
        }
    }
    return true;
}

void setup() {
    Serial.begin(SERIAL_BAUD);
    startBluetooth();
    if (!pinsConfigured()) {
        Serial.println("# Set four distinct, valid GPIO pins in coffee_sensor.ino.");
        return;
    }
    // DS18B20: one externally powered temperature probe on the 1-Wire bus.
    temperatureBus.begin(TEMPERATURE_DATA_PIN);
    temperatureSensor.begin();
    if (!temperatureSensor.getAddress(temperatureAddress, 0) ||
        temperatureAddress[0] != DS18B20MODEL) {
        Serial.println("# DS18B20 initialization failed. Check wiring and pull-up.");
        return;
    }
    temperatureSensor.setResolution(temperatureAddress, TEMPERATURE_RESOLUTION_BITS);
    temperatureSensor.setWaitForConversion(true);

    // TSL2591: the JSON settings below must match these library settings.
    if (!Wire.begin(LIGHT_SDA_PIN, LIGHT_SCL_PIN) || !lightSensor.begin(&Wire)) {
        Serial.println("# TSL2591 initialization failed. Check I2C wiring.");
        return;
    }
    lightSensor.setGain(TSL2591_GAIN_MED);  // 25x.
    lightSensor.setTiming(TSL2591_INTEGRATIONTIME_100MS);

    // SEN0244: read its module's analog output, not the bare electrode.
    if (digitalPinToAnalogChannel(TDS_ANALOG_PIN) < 0) {
        Serial.println("# SEN0244 requires a valid analog input GPIO.");
        return;
    }
    analogReadResolution(ADC_RESOLUTION_BITS);
    analogSetPinAttenuation(TDS_ANALOG_PIN, ADC_11db);
    sensorsReady = true;
}

void loop() {
    if (!sensorsReady) {
        delay(PAUSE_BETWEEN_READINGS_MS);
        return;
    }

    const unsigned long uptimeMs = millis();

    // Wait for a fresh temperature conversion (up to 750 ms at 12 bits).
    const bool converted = temperatureSensor.requestTemperaturesByAddress(
        temperatureAddress
    );
    float temperatureC = converted ? temperatureSensor.getTempC(temperatureAddress) : NAN;
    if (!isfinite(temperatureC) || temperatureC < MIN_TEMPERATURE_C ||
        temperatureC > MAX_TEMPERATURE_C) {
        temperatureC = NAN;  // Library fault codes become JSON null.
    }

    Wire.beginTransmission(TSL2591_ADDR);
    const bool lightAvailable = Wire.endTransmission() == 0;
    const uint32_t lightChannels = lightAvailable ? lightSensor.getFullLuminosity() : 0;
    // Adafruit packs broadband in the lower 16 bits and IR in the upper 16.
    const uint16_t broadbandCounts = lightChannels & UINT16_MAX;
    const uint16_t infraredCounts = lightChannels >> 16;

    // This skips electrical readings above the limit; cool the sample BEFORE
    // immersing the probe. Software cannot protect an already immersed probe.
    const bool sampleCoolEnough = isfinite(temperatureC) &&
        temperatureC <= TDS_MAX_SAMPLE_TEMPERATURE_C;
    // These are successive conversions. ADC calibration is not TDS calibration.
    const uint16_t rawAdc = sampleCoolEnough ? analogRead(TDS_ANALOG_PIN) : 0;
    const uint32_t voltageMv = sampleCoolEnough ? analogReadMilliVolts(TDS_ANALOG_PIN) : 0;

    // Serialize once so USB and BLE carry the same record.
    StreamString reading;
    if (!reading.reserve(READING_BUFFER_BYTES)) {
        Serial.println("# Could not allocate the reading buffer.");
        delay(PAUSE_BETWEEN_READINGS_MS);
        return;
    }
    reading.printf("{\"sequence\":%lu,\"uptime_ms\":%lu,\"temperature_c\":",
                   static_cast<unsigned long>(sequence++), uptimeMs);
    if (isfinite(temperatureC)) {
        reading.print(temperatureC, 2);
    } else {
        reading.print("null");
    }
    if (lightAvailable) {
        reading.printf(",\"broadband_counts\":%u,\"infrared_counts\":%u",
                       static_cast<unsigned int>(broadbandCounts),
                       static_cast<unsigned int>(infraredCounts));
    } else {
        reading.print(",\"broadband_counts\":null,\"infrared_counts\":null");
    }
    reading.printf(",\"gain\":%u,\"integration_ms\":%u",
                   static_cast<unsigned int>(LIGHT_GAIN_MULTIPLIER),
                   static_cast<unsigned int>(LIGHT_INTEGRATION_MS));
    if (sampleCoolEnough) {
        reading.printf(",\"raw_adc\":%u,\"voltage_mv\":%lu}",
                       static_cast<unsigned int>(rawAdc),
                       static_cast<unsigned long>(voltageMv));
    } else {
        reading.print(",\"raw_adc\":null,\"voltage_mv\":null}");
    }
    reading.println();
    Serial.print(reading.c_str());
    publishReading(reading.c_str(), reading.length());
    delay(PAUSE_BETWEEN_READINGS_MS);
}
