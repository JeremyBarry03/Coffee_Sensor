# Coffee Sensor

The repository root is the Expo project for iOS and Android. React Native screens
and navigation live in `src/app/`, with shared UI in `src/components/`. The Python
ingestion tools live in `backend/`. The ESP32 sketch and reading converter live
in `firmware/`.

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

The Home screen lists the latest 200 saved samples. Select one to see its
temperature, electrical signal, and optical profile. Refresh reloads the data;
missing measurements display as unavailable. Explore still contains the starter
examples.

To try the graphs without sensors, enter a sample name and tap **Record**. The
server creates a random snapshot, saves it, and the app selects it automatically.
Each recording gets a unique sample ID even when names repeat. Names are trimmed
and limited to 80 characters. Record is disabled while a request is in progress.
The app labels the sample **Simulated** and shows the generated values for UI
preview. The server saves a UTC recording timestamp and the app displays it in
the phone's local timezone.

Before starting Expo, copy `.env.example` to `.env.local` and set
`EXPO_PUBLIC_API_URL` to the PC's LAN address with port 8000 or a reachable hosted
HTTPS API URL. Reload Expo Go after changing it.
The API address is public configuration, not a secret.

Run the backend in a second terminal:

```powershell
uv run --locked uvicorn backend.main:app --host 0.0.0.0 --port 8000
```

The app draws the optical chart with Gifted Charts on Android and iOS.
The cards and bars use the same JSON profile and refer to the same measurement.
The app shows loading, connection errors, and an empty state when the database
has no samples.
Simulated measurements are created only when Record is requested, not at startup.

## Run the Python tools

From the repository root:

```powershell
uv sync --locked
uv run --locked python -m backend.store_readings --help
```

## Run the sample profile API

The backend prepares a JSON snapshot of one coffee sample with temperature in
degrees C, electrical signal in mV, and broadband and infrared sensor counts.
Python owns measurement validation and analytics. Expo owns chart rendering and
styling in `src/components/optical-chart.tsx`.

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
| `POST /api/recordings` | Creates a named simulated snapshot; body: `{"name": "Morning coffee"}`; returns the saved sample with status 201 |
| `GET /api/samples?limit=50&offset=0` | Sample identities, reading counts, and latest insertion IDs |
| `GET /api/samples/profile?device_id=sensor-1&sample_id=brew-001` | JSON for the measurement cards and optical values |

Device and sample IDs are required query parameters on the profile endpoint.
URL-encode them when building requests. A sample is identified by the pair, so
the same sample ID on two devices stays separate. Lists are ordered by latest
insertion, with a default page size of 50 and maximum of 200. Unknown samples
return 404, invalid parameters 422, and unavailable storage 503.

The profile uses the **latest inserted record**, not an average or the highest
sequence/uptime. Both cards and both optical channels come from that same record,
including after a device restart. `display_name` uses the saved name when present,
otherwise the sample ID. The response also includes
`reading_id`, `sequence`, `uptime_ms`, and `processed_at_utc` for provenance.
Processing time is not a sensor capture timestamp.

Named simulations additionally have `recorded_at_utc` and `is_simulated: true`.
Names and source metadata are stored in the additive `sample_metadata` table;
existing captures are preserved. For older imports, `recorded_at_utc` is null
and the UI labels their processing timestamp as "Saved" instead of "Recorded".

The profile endpoint accepts an optional positive `reading_id` to select a
specific snapshot. A reading ID from another device/sample returns 404. Omitting
it always selects the latest insertion.

Missing measurements remain JSON `null`; show them as unavailable in the UI.
The plot labels missing optical values "Unavailable" and measured zero as "0".
It displays acquisition gain and integration time. These are raw counts and
electrical measurements, not calibrated coffee strength or TDS. The firmware
can omit electrical readings when temperature is unavailable or above 55 C;
the API does not substitute an older electrical reading.

Profile responses are marked `no-store`.

For phone testing, bind Uvicorn with `--host 0.0.0.0` and use a backend address
reachable from the phone. Phone `localhost` refers to the phone itself.
Expo's development server and FastAPI run as separate processes.

## Backend verification

Use the interactive API docs at `/docs` to exercise the endpoints against your
recordings. Automated recording tests use temporary databases, not app data.

```powershell
uv run --locked python -m unittest discover -s backend -v
uv run --locked ruff check backend
uv run --locked ruff format --check backend
uv run --locked mypy backend --explicit-package-bases --ignore-missing-imports --check-untyped-defs
```

`uv sync --locked --no-dev` installs only runtime dependencies for deployment.
Use Uvicorn without `--reload` outside development.
