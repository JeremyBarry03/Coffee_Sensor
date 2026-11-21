# Coffee Sensor

The repository root is the Expo project. React Native screens and navigation
live in `src/app/`, with shared UI in `src/components/`. The Python ingestion
tools live in `backend/` and the ESP32 sketch and reading converter live in
`firmware/`.

## Run the Expo app

From the repository root, use a Node.js LTS release supported by Expo SDK 58:

```powershell
npm ci
npx expo start
```

Open the QR code with an Expo Go client that supports SDK 58. Keep the phone
and computer on the same Wi-Fi. On iPhone, sign in to Expo Go and run
`npx expo login` on the computer with the same Expo account. See the
[Expo setup guide](https://docs.expo.dev/get-started/start-developing/) for
details.

The app currently shows Home and Explore screens adapted from the Expo starter.

## Run the Python tools

From the repository root:

```powershell
uv sync --locked
uv run --locked python -m backend.store_readings --help
```

## Run the sample profile API

The backend provides a snapshot of one coffee sample: temperature in degrees C,
electrical signal in mV, and a horizontal Plotly bar chart of broadband and
infrared sensor counts. The Expo screens are not connected to this API yet.

Each graph lives in its own module under `backend/graphs/`. The optical figure
and its HTML renderer are in `backend/graphs/optical_profile.py`; shared Plotly
script loading lives in `backend/graphs/plotly_assets.py`.

Install the locked Python environment and start FastAPI from the repository root:

```powershell
uv sync --locked
uv run --locked uvicorn backend.main:app --reload --port 8000
```

Open <http://127.0.0.1:8000/docs> to try the endpoints. Startup creates the
database directory and readings table if needed. It never seeds sample data.

No environment variables are required. `COFFEE_DATABASE_PATH` optionally selects
a different SQLite file; the default is `data/readings.sqlite3` under the
repository root. Set this before starting the API, for example:

```powershell
$env:COFFEE_DATABASE_PATH = 'C:\coffee-data\readings.sqlite3'
```

Use a persistent path when hosting. The API and ingestion command must point to
the same database file. To import an existing firmware JSONL capture using the
default database (replace `readings.jsonl` with your capture's actual path):

```powershell
uv run --locked python -m backend.store_readings --input readings.jsonl --device-id sensor-1 --sample-id brew-001 --database data/readings.sqlite3
```

Each capture line must use the existing flat firmware schema: `sequence`,
`uptime_ms`, `temperature_c`, `broadband_counts`, `infrared_counts`, `gain`,
`integration_ms`, `raw_adc`, and `voltage_mv`. The importer reuses the converter's
validation, adds device/sample identity and processing time, and stores each
accepted line. It logs rejected lines and returns a failing exit status if any
line is rejected; already accepted lines remain stored.

| Endpoint | Returns |
| --- | --- |
| `GET /api/health` | Database availability |
| `GET /api/samples?limit=50&offset=0` | Sample identities, reading counts, and latest insertion IDs |
| `GET /api/samples/profile?device_id=sensor-1&sample_id=brew-001` | JSON for the measurement cards and optical values |
| `GET /api/samples/optical-profile?device_id=sensor-1&sample_id=brew-001` | Interactive Plotly HTML for an Expo WebView |

Device and sample IDs are required query parameters on both profile endpoints.
URL-encode them when building requests. A sample is identified by the pair, so
the same sample ID on two devices stays separate. Lists are ordered by latest
insertion, with a default page size of 50 and maximum of 200. Unknown samples
return 404, invalid parameters 422, and unavailable storage 503.

The profile uses the **latest inserted record**, not an average or the highest
sequence/uptime. Both cards and both optical channels come from that same record,
including after a device restart. `display_name` currently equals `sample_id`;
the database has no separate coffee-name field. The response also includes
`reading_id`, `sequence`, `uptime_ms`, and `processed_at_utc` for provenance.
Processing time is not a sensor capture timestamp.

Both profile endpoints accept an optional positive `reading_id`. After loading
the JSON profile, pass its `reading_id` to the HTML URL to keep the cards and
chart on the same snapshot while new readings arrive. A reading ID from another
device/sample returns 404. Omitting it always selects the latest insertion.

Missing measurements remain JSON `null`; show them as unavailable in the UI.
The plot labels missing optical values "Unavailable" and measured zero as "0".
It displays acquisition gain and integration time. These are raw counts and
electrical measurements, not calibrated coffee strength or TDS. The firmware
can omit electrical readings when temperature is unavailable or above 55 C;
the API does not substitute an older electrical reading.

The HTML endpoint displays the chart only; the JSON endpoint supplies the cards.
The chart loads a versioned Plotly script from this same API, cached separately
to avoid downloading an embedded bundle with every profile. It does not need a
third-party CDN. Profile responses are marked `no-store`. A future frontend
integration can call the JSON endpoint and load the HTML URL in a WebView.

For phone testing, bind Uvicorn with `--host 0.0.0.0` and use a backend address
reachable from the phone. Phone `localhost` refers to the phone, not the PC.
Expo's development server and FastAPI are separate processes. The Expo web target
will need a web-specific chart renderer and any required cross-origin setup.

## Backend verification

Tests use synthetic measurements in temporary databases only, through the real
conversion/ingestion pipeline. They never load demonstration data into the app.

```powershell
uv run --locked python -m unittest discover -s backend -v
uv run --locked ruff check backend
uv run --locked ruff format --check backend
uv run --locked mypy backend --explicit-package-bases --ignore-missing-imports --check-untyped-defs
```

`uv sync --locked --no-dev` installs only runtime dependencies for deployment.
Use Uvicorn without `--reload` outside development.
