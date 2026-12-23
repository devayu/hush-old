#!/bin/sh
set -eu
umask 077
# Keep key material out of the environment and outside the persistent database volume.
if [ -n "${HUSH_MASTER_KEYS:-}" ]; then
  HUSH_MASTER_KEYS_FILE=$(mktemp /tmp/hush-keys.XXXXXXXX)
  printf '%s\n' "$HUSH_MASTER_KEYS" > "$HUSH_MASTER_KEYS_FILE"
  unset HUSH_MASTER_KEYS
  export HUSH_MASTER_KEYS_FILE
fi
if [ -n "${HUSH_KMS_CREDENTIALS:-}" ]; then
  HUSH_KMS_CREDENTIALS_FILE=$(mktemp /tmp/hush-kms.XXXXXXXX)
  printf '%s\n' "$HUSH_KMS_CREDENTIALS" > "$HUSH_KMS_CREDENTIALS_FILE"
  unset HUSH_KMS_CREDENTIALS
  export HUSH_KMS_CREDENTIALS_FILE
fi
exec "$@"
