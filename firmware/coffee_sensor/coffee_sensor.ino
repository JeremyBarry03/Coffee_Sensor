// Seeed Studio XIAO ESP32-C3, ESP32 core 3.3.12; Arduino libraries: Adafruit TSL2591 1.4.5,
// Adafruit Unified Sensor 1.1.15, Adafruit BusIO 1.17.4,
// DallasTemperature 4.0.6, OneWire 2.3.8.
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

#if !defined(ARDUINO_XIAO_ESP32C3) || !defined(CONFIG_IDF_TARGET_ESP32C3)
#error "Select XIAO_ESP32C3 for this pin map."
#endif
#if !ARDUINO_USB_CDC_ON_BOOT
#error "Enable USB CDC On Boot to stream readings over the XIAO USB connector."
#endif

constexpr uint8_t TEMPERATURE_DATA_PIN = D2;  // GPIO4, DFR0198 DS18B20
constexpr uint8_t LIGHT_SDA_PIN = D4;         // GPIO6, Adafruit TSL2591 #1980
constexpr uint8_t LIGHT_SCL_PIN = D5;         // GPIO7
constexpr uint8_t TDS_ANALOG_PIN = A1;        // D1 / GPIO3, SEN0244 A, ADC1_CH3
static_assert(TEMPERATURE_DATA_PIN == 4 && LIGHT_SDA_PIN == 6 && LIGHT_SCL_PIN == 7 &&
              TDS_ANALOG_PIN == D1 && TDS_ANALOG_PIN == 3, "Unexpected XIAO pin map");
constexpr unsigned long SERIAL_BAUD = 115200;
constexpr unsigned long PAUSE_BETWEEN_READINGS_MS = 1000;
constexpr uint8_t TEMPERATURE_RESOLUTION_BITS = 12;
constexpr uint8_t ADC_RESOLUTION_BITS = 12;
constexpr float MIN_TEMPERATURE_C = -55.0f;
constexpr float MAX_TEMPERATURE_C = 125.0f;
constexpr float TDS_MAX_SAMPLE_TEMPERATURE_C = 55.0f;
constexpr uint16_t LIGHT_GAIN_MULTIPLIER = 25;
constexpr uint16_t LIGHT_INTEGRATION_MS = 300;
constexpr size_t READING_BUFFER_BYTES = 256;

OneWire temperatureBus;
DallasTemperature temperatureSensor(&temperatureBus);
DeviceAddress temperatureAddress{};
Adafruit_TSL2591 lightSensor;
bool temperatureReady = false;
bool lightReady = false;
bool wireReady = false;
uint32_t sequence = 0;

float readTemperatureC() {
    if (!temperatureReady) {
        temperatureSensor.begin();
        temperatureReady = temperatureSensor.getAddress(temperatureAddress, 0) &&
            temperatureAddress[0] == DS18B20MODEL &&
            temperatureSensor.setResolution(temperatureAddress, TEMPERATURE_RESOLUTION_BITS);
    }
    if (temperatureReady && temperatureSensor.requestTemperaturesByAddress(temperatureAddress).result) {
        const float value = temperatureSensor.getTempC(temperatureAddress);
        if (isfinite(value) && value >= MIN_TEMPERATURE_C && value <= MAX_TEMPERATURE_C) {
            return value;
        }
    }
    temperatureReady = false;
    return NAN;
}

bool readLightRegisters(uint8_t reg, uint8_t *data, size_t length) {
    Wire.beginTransmission(TSL2591_ADDR);
    Wire.write(TSL2591_COMMAND_BIT | reg);
    if (Wire.endTransmission(false) != 0 || Wire.requestFrom(TSL2591_ADDR, length) != length) {
        return false;
    }
    return Wire.readBytes(data, length) == length;
}

bool readLight(uint16_t &broadband, uint16_t &infrared) {
    if (!wireReady) {
        wireReady = Wire.begin(LIGHT_SDA_PIN, LIGHT_SCL_PIN, 100000);
        if (!wireReady) return false;
        Wire.setTimeOut(50);
    }
    if (!lightReady) {
        if (!lightSensor.begin(&Wire)) return false;
        lightSensor.setGain(TSL2591_GAIN_MED);
        lightSensor.setTiming(TSL2591_INTEGRATIONTIME_300MS);
    }
    // A power interruption can reset the control register while the bus still responds.
    uint8_t control;
    if (!readLightRegisters(TSL2591_REGISTER_CONTROL, &control, 1) ||
        control != (TSL2591_GAIN_MED | TSL2591_INTEGRATIONTIME_300MS)) {
        return false;
    }

    lightSensor.enable();
    delay(LIGHT_INTEGRATION_MS + 60);  // Same integration margin as the Adafruit driver.
    // getFullLuminosity() in 1.4.5 drops I2C errors. Read STATUS followed by
    // the four channel bytes and check AVALID before publishing either count.
    uint8_t data[5];
    const bool complete = readLightRegisters(TSL2591_REGISTER_DEVICE_STATUS, data, sizeof(data));
    lightSensor.disable();
    if (!complete || !(data[0] & 0x01)) return false;
    broadband = uint16_t(data[2]) << 8 | data[1];
    infrared = uint16_t(data[4]) << 8 | data[3];
    return true;
}

void setup() {
    Serial.setTxBufferSize(2048);
    Serial.begin(SERIAL_BAUD);
    Serial.setTxTimeoutMs(10);  // Keep BLE running when the USB reader stalls.
    temperatureBus.begin(TEMPERATURE_DATA_PIN);
    temperatureSensor.setWaitForConversion(true);
    analogReadResolution(ADC_RESOLUTION_BITS);
    // Set the default before the first temperature-permitted ADC read attaches the pin.
    analogSetAttenuation(ADC_11db);  // C3 ~0-2.5 V, SEN0244 0-2.3 V.
    startBluetooth();
}

void loop() {
    const unsigned long uptimeMs = millis();
    const float temperatureC = readTemperatureC();
    uint16_t broadbandCounts = 0;
    uint16_t infraredCounts = 0;
    lightReady = readLight(broadbandCounts, infraredCounts);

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
    if (lightReady) {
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
    if (Serial) Serial.print(reading.c_str());
    publishReading(reading.c_str(), reading.length());
    delay(PAUSE_BETWEEN_READINGS_MS);
}
