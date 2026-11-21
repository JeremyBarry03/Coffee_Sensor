"""Plotly rendering for a coffee sample's measured optical profile."""

from html import escape

import plotly.graph_objects as go

from backend.graphs.plotly_assets import PLOTLY_SCRIPT_PATH
from backend.profiles import SampleProfile

OPTICAL_CHANNELS = ("Broadband", "Infrared")
OPTICAL_COLORS = ("#88623f", "#b97753")


def build_optical_figure(profile: SampleProfile) -> go.Figure:
    """Keep missing counts absent and distinguish them from measured zero."""
    counts = (
        profile.optical.broadband_counts,
        profile.optical.infrared_counts,
    )
    figure = go.Figure(
        go.Bar(
            x=counts,
            y=OPTICAL_CHANNELS,
            orientation="h",
            marker_color=OPTICAL_COLORS,
            hovertemplate="%{y}: %{x} counts<extra></extra>",
        )
    )
    for channel, count in zip(OPTICAL_CHANNELS, counts):
        figure.add_annotation(
            x=0 if count is None else count,
            y=channel,
            text="Unavailable" if count is None else str(count),
            showarrow=False,
            xanchor="left",
            xshift=6,
        )
    figure.update_layout(
        title={"text": "Optical profile"},
        template="plotly_white",
        showlegend=False,
        margin={"l": 85, "r": 85, "t": 60, "b": 60},
        height=300,
        xaxis={"title": {"text": "Sensor counts"}, "rangemode": "tozero"},
        yaxis={"autorange": "reversed"},
        font={"family": "Arial, sans-serif", "size": 14},
    )
    return figure


def render_optical_html(profile: SampleProfile) -> str:
    """Render a responsive WebView page with a cacheable, same-server script.

    No CDN is needed. User-supplied identifiers stay in escaped HTML instead
    of being interpolated into the graph's executable script.
    """
    chart = build_optical_figure(profile).to_html(
        full_html=False,
        include_plotlyjs=PLOTLY_SCRIPT_PATH,
        div_id="optical-profile",
        config={"responsive": True, "displayModeBar": False},
    )
    name = escape(profile.display_name)
    return (
        '<!doctype html><html lang="en"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width, initial-scale=1">'
        f"<title>Optical profile - {name}</title>"
        "<style>body{margin:0;background:white;font-family:Arial,sans-serif}"
        "p{margin:0 16px 12px;color:#555;font-size:13px}</style></head><body>"
        f"{chart}<p>Gain: {profile.optical.gain}x; "
        f"integration: {profile.optical.integration_ms} ms. "
        "Raw sensor counts; unavailable readings are not zero.</p></body></html>"
    )
