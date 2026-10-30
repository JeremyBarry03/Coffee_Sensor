"""Convert decoded sensor readings from JSON Lines into the app message format."""

import argparse
import json
import math
import sys
from contextlib import ExitStack
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal, Mapping, Sequence, TextIO, TypedDict


SCHEMA_VERSION: Literal[1] = 1
STREAM_PATH = "-"
EXIT_SUCCESS = 0
EXIT_FAILURE = 1
TEMPERATURE_MIN_C = -55
TEMPERATURE_MAX_C = 125
LIGHT_MAX_COUNTS = 65535
LIGHT_GAIN_MULTIPLIERS = (1, 25, 428, 9876)
LIGHT_INTEGRATION_TIMES_MS = (100, 200, 300, 400, 500, 600)
REQUIRED_FIELDS = frozenset({
    "sequence", "uptime_ms", "temperature_c", "broadband_counts",
    "infrared_counts", "gain", "integration_ms", "raw_adc", "voltage_mv",
})


class LightReading(TypedDict):
    broadband_counts: int | None
    infrared_counts: int | None
    gain: int
    integration_ms: int


class ElectricalReading(TypedDict):
    raw_adc: int | None
    voltage_mv: int | float | None


class ConvertedReading(TypedDict):
    version: Literal[1]
    sequence: int
    uptime_ms: int
    temperature_c: int | float | None
    light: LightReading
    tds: ElectricalReading


def _check_bounds(
    value: int | float,
    field: str,
    minimum: int | float,
    maximum: int | float | None,
) -> None:
    if value < minimum:
        raise ValueError(f"{field} must be >= {minimum}; received {value!r}")
    if maximum is not None and value > maximum:
        raise ValueError(f"{field} must be <= {maximum}; received {value!r}")


def _read_integer(
    reading: Mapping[str, object],
    field: str,
    maximum: int | None = None,
) -> int:
    value = reading[field]
    if not isinstance(value, int) or isinstance(value, bool):
        raise ValueError(f"{field} must be an integer; received {value!r}")
    _check_bounds(value, field, minimum=0, maximum=maximum)
    return value


def _read_optional_integer(
    reading: Mapping[str, object],
    field: str,
    maximum: int | None = None,
) -> int | None:
    if reading[field] is None:
        return None
    return _read_integer(reading, field, maximum)


def _read_measurement(
    reading: Mapping[str, object],
    field: str,
    minimum: int | float = 0,
    maximum: int | float | None = None,
) -> int | float | None:
    value = reading[field]
    if value is None:
        return None
    if not isinstance(value, (int, float)) or isinstance(value, bool):
        raise ValueError(f"{field} must be a finite number; received {value!r}")
    if isinstance(value, float) and not math.isfinite(value):
        raise ValueError(f"{field} must be a finite number; received {value!r}")
    _check_bounds(value, field, minimum, maximum)
    return value


def convert_reading(reading: object) -> ConvertedReading:
    """Reshape one decoded reading; null measurements remain null.

    No electrical calibration, temperature compensation, or coffee TDS
    estimation is performed. Unknown fields are rejected to prevent silent
    loss of data when the upstream format changes.
    """
    if not isinstance(reading, dict):
        raise ValueError("each reading must be a JSON object")
    missing = REQUIRED_FIELDS - reading.keys()
    extra = reading.keys() - REQUIRED_FIELDS
    if missing:
        raise ValueError(f"missing fields: {', '.join(sorted(missing))}")
    if extra:
        raise ValueError(f"unknown fields: {', '.join(sorted(map(str, extra)))}")

    gain = _read_integer(reading, "gain")
    integration = _read_integer(reading, "integration_ms")
    if gain not in LIGHT_GAIN_MULTIPLIERS:
        raise ValueError(
            f"gain must be one of {LIGHT_GAIN_MULTIPLIERS}; received {gain!r}"
        )
    if integration not in LIGHT_INTEGRATION_TIMES_MS:
        raise ValueError(
            f"integration_ms must be one of {LIGHT_INTEGRATION_TIMES_MS}; "
            f"received {integration!r}"
        )

    return {
        "version": SCHEMA_VERSION,
        "sequence": _read_integer(reading, "sequence"),
        "uptime_ms": _read_integer(reading, "uptime_ms"),
        "temperature_c": _read_measurement(
            reading, "temperature_c", TEMPERATURE_MIN_C, TEMPERATURE_MAX_C
        ),
        "light": {
            "broadband_counts": _read_optional_integer(
                reading, "broadband_counts", LIGHT_MAX_COUNTS
            ),
            "infrared_counts": _read_optional_integer(
                reading, "infrared_counts", LIGHT_MAX_COUNTS
            ),
            "gain": gain,
            "integration_ms": integration,
        },
        "tds": {
            "raw_adc": _read_optional_integer(reading, "raw_adc"),
            "voltage_mv": _read_measurement(reading, "voltage_mv"),
        },
    }


def _convert_stream(
    source: TextIO,
    destination: TextIO,
    device_id: str,
    sample_id: str,
) -> int:
    """Write valid records and return the number of rejected input lines."""
    rejected = 0
    for line_number, line in enumerate(source, 1):
        if not line.strip():
            continue
        try:
            converted = convert_reading(json.loads(line))
        except (ValueError, OverflowError) as error:
            print(f"Line {line_number} rejected: {error}", file=sys.stderr)
            rejected += 1
            continue
        record = {
            **converted,
            "device_id": device_id,
            "sample_id": sample_id,
            # Conversion time on this computer, not sensor capture time.
            "processed_at_utc": datetime.now(timezone.utc).isoformat(),
        }
        destination.write(f"{json.dumps(record, allow_nan=False)}\n")
        destination.flush()
    return rejected


def _parse_arguments(argv: Sequence[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--input", default=STREAM_PATH, help="JSON Lines file, or - for stdin"
    )
    parser.add_argument(
        "--output", default=STREAM_PATH, help="New JSON Lines file, or - for stdout"
    )
    parser.add_argument(
        "--device-id", required=True, help="Device identifier supplied by you"
    )
    parser.add_argument(
        "--sample-id", required=True, help="Coffee sample identifier supplied by you"
    )
    args = parser.parse_args(argv)
    if not args.device_id.strip() or not args.sample_id.strip():
        parser.error("device-id and sample-id must not be blank")
    return args


def main(argv: Sequence[str] | None = None) -> int:
    """Convert JSON Lines from a file or stdin; return a CLI exit status."""
    args = _parse_arguments(argv)
    try:
        with ExitStack() as stack:
            source = sys.stdin
            if args.input != STREAM_PATH:
                source = stack.enter_context(
                    Path(args.input).open(encoding="utf-8-sig")
                )
            destination = sys.stdout
            if args.output != STREAM_PATH:
                destination = stack.enter_context(
                    Path(args.output).open("x", encoding="utf-8", newline="\n")
                )
            rejected = _convert_stream(
                source, destination, args.device_id, args.sample_id
            )
    except (OSError, UnicodeError) as error:
        print(f"Conversion failed: {error}", file=sys.stderr)
        return EXIT_FAILURE
    return EXIT_FAILURE if rejected else EXIT_SUCCESS


if __name__ == "__main__":
    raise SystemExit(main())
