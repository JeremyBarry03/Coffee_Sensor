# Coffee Sensor

The repository root is the Expo project for iOS. Screens and
navigation live in `src/app/`, shared UI in `src/components/`, and the API and
ingestion tools in `backend/`. The ESP32 sketch and reading converter live in
`firmware/`.

## Run Brew

From the repository root, use a Node.js LTS release supported by Expo SDK 58.

```powershell
npm ci
npx expo start
```

Press `s` in the Expo terminal if needed to switch to Expo Go, then open the QR
code with Expo Go for SDK 58. Keep the phone and computer on the
same Wi-Fi. On iPhone, sign in to Expo Go and run `npx expo login` on the
computer with the same account. [Expo setup guide](https://docs.expo.dev/get-started/start-developing/)

Set `EXPO_PUBLIC_API_URL` in `.env.local` to the PC's LAN address with port 8000
or a reachable HTTPS API URL. Reload Expo Go after changing it. Expo includes
this public configuration value in the app bundle.

Create a local Postgres database named `coffee_sensor`. Set `DATABASE_URL`
to its connection URL in the terminal that runs FastAPI. The database role
needs permission to create tables and indexes in the target schema. Keep the
URL in your server environment. The Expo app only needs `EXPO_PUBLIC_API_URL`.

From the repository root, start FastAPI in a second terminal. Replace
`YOUR_ROLE` and supply credentials through your normal Postgres setup.

```powershell
$env:DATABASE_URL = 'postgresql://YOUR_ROLE@127.0.0.1:5432/coffee_sensor'
uv sync --locked
uv run backend.main.py
```

- **Live** shows the sensor temperature, electrical signal, raw optical counts,
  and a recent temperature trend. **Save sample** captures the reading shown
  when the form opened.
- **History** lists the latest 200 saved brews. Tap a brew for its measurements,
  optical profile, and available temperature history. Pull to refresh the list.
- **Compare** shows two distinct saved brews side by side and overlays their
  temperature traces when both have multiple measured temperatures.
- **Perfect Cup** unlocks after five distinct, rated, real brews with usable
  readings. **Generate ideal cup** shows the readings from the highest-rated
  brew, with ties going to the latest one.
  With at least 20 usable rated brews, logistic regression can learn from
  temperature, raw optical counts, and electrical voltage. It uses optical
  counts at the most common gain and integration time in training, fills
  missing values from the training medians, and scales each measurement.
  It trains on older brews and checks the latest six. If both rating groups
  are represented and balanced accuracy reaches 75%, it selects the saved
  brew rated 8/10 or higher that scores best under the model.
  **View source brew** opens the saved readings used for the result.

To try the screens without a sensor, use **Create demo sample** on Live. Each
demo is a single snapshot labeled **Simulated**. Names support up to 80
characters. Saved dates use the phone's local timezone.

The app bundles Figtree with its license in `assets/fonts/OFL.txt`. [Figtree](https://github.com/erikdkennedy/figtree)

## Connect a sensor over Bluetooth

The USB-powered **Seeed Studio XIAO ESP32-C3** advertises as **Coffee Sensor**.
Its TSL2591 measures ambient light. The build uses three sensors and no external LEDs.

| Sensor connection | Printed XIAO pin | ESP32-C3 GPIO |
| --- | --- | --- |
| DFRobot DFR0198 DS18B20 temperature probe, DATA | D2 | 4 |
| Adafruit #1980 TSL2591, SDA | D4 / SDA | 6 |
| Adafruit #1980 TSL2591, SCL | D5 / SCL | 7 |
| DFRobot SEN0244 TDS board, analog output A | D1 / A1 | 3 (ADC1 channel 3) |

Use XIAO **3V3** and common **GND** for all three modules. Connect a 4.7 kΩ
pull-up between the DS18B20 data line and 3V3. The TSL2591 uses address `0x29`,
25× gain and 300 ms integration. The SEN0244 outputs 0–2.3 V, within the
ESP32-C3’s 0–2.5 V measurement range at 11 dB attenuation. The firmware reports
the raw 12-bit ADC count and calibrated millivolts from successive conversions.
When temperature is unavailable or above 55 °C, it skips both conversions and
sends `null` for both fields. Keep the TDS probe out of samples above 55 °C.

In Arduino IDE, install **esp32 by Espressif Systems 3.3.12**, select
**XIAO_ESP32C3**, and set **USB CDC On Boot** to **Enabled**. Use OneWire
2.3.8, DallasTemperature 4.0.6, Adafruit TSL2591 Library 1.4.5, Adafruit
Unified Sensor 1.1.15 and Adafruit BusIO 1.17.4. Upload
`firmware/coffee_sensor/coffee_sensor.ino` and open the Serial Monitor at
**115200 baud**. USB and Bluetooth carry the same newline-delimited JSON.

On a Mac with Xcode set up, connect a physical iPhone and run from the repo root:

```powershell
npm ci
npx expo run:ios --device
```

Select the iPhone when prompted and set up Xcode signing if required. See
[Expo's local iOS build guide](https://docs.expo.dev/guides/local-app-development/).
Open **Live**, tap **Connect sensor**, and grant the Bluetooth permission when
prompted. Brew connects to the first nearby board advertising the Coffee
Sensor service. The phone can receive readings directly from the ESP32
without running FastAPI. Tap **Disconnect sensor** to return to the USB feed.
While connected, tap **Save sample** to upload the selected Bluetooth reading
to History. Live Bluetooth display works without FastAPI, and saving requires
the configured API to be reachable. Expo Go supports the USB feed and demos.

## Feed Live from the sensor

For USB, pipe a running serial monitor's firmware JSON Lines into the ingestion command.
This example uses Arduino CLI. Replace `COM7` with the sensor's actual port. [Arduino CLI monitor](https://docs.arduino.cc/arduino-cli/commands-reference/arduino-cli_monitor)

```powershell
arduino-cli monitor --port COM7 --config baudrate=115200 --quiet --raw | uv run --locked python -m backend.store_readings --live --device-id sensor-1 --sample-id live-capture
```

Set `DATABASE_URL` in the ingestion terminal to a connection URL for the same
Postgres database and schema used by FastAPI. If Postgres is hosted, the
ingestion machine needs a reachable database endpoint.

Live follows the device and capture that reported most recently. A reading is
fresh for up to ten seconds after arrival on the ingestion host. The live
buffer retains the latest 600 readings. Saving copies the selected reading and
up to 119 preceding readings from its uninterrupted sensor window into History.
Retrying the same save returns the same brew.

## Import a saved capture

```powershell
uv run --locked python -m backend.store_readings --input readings.jsonl --device-id sensor-1 --sample-id brew-001
```

Set `DATABASE_URL` in the import terminal as for the live feed. Use the flat
firmware schema with `sequence`, `uptime_ms`, `temperature_c`,
`broadband_counts`, `infrared_counts`, `gain`, `integration_ms`, `raw_adc`, and
`voltage_mv`. The importer validates each line, adds device and sample
identity and processing time, and commits valid readings. It logs rejected
lines and returns a failing exit status when any line is rejected.

## Host the API on Render

Create a Postgres database and a Python web service in the same Render region.
The free plans work for a class demo. Free Postgres expires 30 days after
creation. [Render free-tier limits](https://render.com/docs/free#free-postgres)

| Web service setting | Value |
| --- | --- |
| Build command | `uv sync --locked --no-dev` |
| Start command | `uv run --locked --no-dev uvicorn backend.main:app --host 0.0.0.0 --port $PORT` |
| Health check path | `/api/health` |
| Environment variable | `DATABASE_URL` set to the Postgres Internal Database URL |

Set `EXPO_PUBLIC_API_URL` in `.env.local` to the web service's HTTPS URL and
restart Expo. Keep `DATABASE_URL` in Render's server environment. The hosted
database keeps saved brews across API restarts.

## API

Open <http://127.0.0.1:8000/docs> to try the endpoints. Startup initializes
the tables in the Postgres database configured by `DATABASE_URL`.
A demo is created when requested from the app.

| Endpoint | Returns |
| --- | --- |
| `GET /api/health` | Database availability |
| `GET /api/live` | Latest live profile and remaining freshness in milliseconds |
| `POST /api/live/samples` | Saves the given `device_id` and live `reading_id` under the supplied `name` |
| `POST /api/bluetooth/samples` | Saves one phone-captured reading from `name`, `device_id`, `received_at`, and the flat firmware fields in `reading` |
| `POST /api/recordings` | Creates a demo from a body such as `{"name": "Morning coffee"}` and returns the saved sample with status 201 |
| `GET /api/samples?limit=50&offset=0` | Saved brew summaries, including taste ratings |
| `GET /api/perfect-cup` | Eligible rating count, unlock threshold, and the selected reference reading once unlocked |
| `GET /api/samples/profile?device_id=sensor-1&sample_id=brew-001` | Measurements, temperature series, and taste rating for a saved brew |
| `PUT /api/samples/rating?device_id=sensor-1&sample_id=brew-001` | Saves or replaces the brew's integer rating from 1 to 10, sent as `{"rating": 8}` |

A saved sample is identified by the device ID and sample ID together.
URL-encode both IDs when building requests. The sample list is ordered by
latest insertion with a default page size of 50 and a maximum of 200.

Saved brew summaries and profiles return `tds` as `null` or an object
with a mass `fraction` and a `source` of `dilution`, `optical`, or `simulated`.
For example, a fraction of `0.0125` displays as `1.25%`. On startup,
the API backfills the original calibration samples when they exist,
preserving any TDS reference already stored in Postgres. Dilution estimates
use the stored TDS assumption and known coffee fraction. Other saved brews
with matching sensor settings use a linear estimate between the water and
reference coffee readings, capped at those endpoints. Live sensor readings
have no TDS estimate.

The profile defaults to the latest inserted reading. An optional positive
`reading_id` selects a specific snapshot. An unknown sample or a reading ID
from another sample returns 404. Invalid parameters return 422 and unavailable
storage returns 503. Live and saved profile responses use `Cache-Control: no-store`.

All snapshot measurements come from the selected reading. Temperature traces
use device uptime relative to the first retained point and start a new window
after a sensor restart. Missing temperatures leave gaps. The optical profile
reports raw sensor counts with gain and integration time. Missing measurements
display as **Unavailable** and measured zero displays as zero. The firmware can
omit the electrical signal when temperature is unavailable or above 55 °C.

`processed_at_utc` records when the ingestion host handled the reading. Named
live saves carry the selected reading's arrival time as `recorded_at_utc`.
Named demos carry their creation time and `is_simulated: true`. Imported
readings display their processing time with a **Saved** label.

## Verification

Create a separate Postgres database named `coffee_sensor_test` and set
`TEST_DATABASE_URL` to its connection URL. The test role needs permission to
create schemas in that database. Each test creates and drops its own schema.

```powershell
$env:TEST_DATABASE_URL = 'postgresql://YOUR_ROLE@127.0.0.1:5432/coffee_sensor_test'
npx expo lint
npx tsc --noEmit
node --test tests/*.test.mjs
uv run --locked python -m unittest discover -s backend -v
uv run --locked ruff check backend
uv run --locked ruff format --check backend
uv run --locked mypy backend --explicit-package-bases --ignore-missing-imports --check-untyped-defs
```

`uv sync --locked --no-dev` installs only runtime dependencies for deployment.
Use Uvicorn without `--reload` outside development.
