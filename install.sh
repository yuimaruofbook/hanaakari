#!/bin/sh
command -v uv >/dev/null || { echo "uv is required: https://docs.astral.sh/uv/getting-started/installation/"; exit 1; }
exec uv run --no-project --python 3.13 "$(dirname "$0")/install.py"
