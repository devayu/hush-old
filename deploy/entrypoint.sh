#!/bin/sh
set -eu
umask 077
# Keep the runtime key file outside the persistent database volume.
if [ -n "${HUSH_MASTER_KEYS:-}" ]; then
  HUSH_MASTER_KEYS_FILE=$(mktemp /tmp/hush-keys.XXXXXXXX)
  printf '%s\n' "$HUSH_MASTER_KEYS" > "$HUSH_MASTER_KEYS_FILE"
  unset HUSH_MASTER_KEYS
  export HUSH_MASTER_KEYS_FILE
fi
exec "$@"
