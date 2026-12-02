#!/bin/sh
cd "$(dirname "$0")" || exit 1
printf '%s\n' "$(date +%s)" >> .verify_calls.log
exec python -m unittest -q test_integration
