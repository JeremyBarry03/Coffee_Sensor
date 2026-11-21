"""Shared versioned Plotly JavaScript used by graph HTML pages."""

from functools import cache

from plotly.offline import get_plotlyjs, get_plotlyjs_version

PLOTLY_SCRIPT_PATH = f"/api/assets/plotly-{get_plotlyjs_version()}.min.js"


@cache
def plotly_javascript() -> str:
    """Load the installed Plotly bundle once, without any external requests."""
    return get_plotlyjs()
