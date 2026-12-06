#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec node --experimental-strip-types --no-warnings=ExperimentalWarning "${SCRIPT_DIR}/ops/rejoin-old-primary.ts" "$@"
