#!/usr/bin/env bash
# Ships new Till code to an existing deployment: uploads wasm/tillfront_till.wasm
# and points the Factory at it, so tills opened from now on run the new code.
# Existing tills keep the code they were deployed with (the app checks
# `version()` and hides what an older till can't do). The old hash is kept in
# deployments/<network>.json so the fee relayer still sponsors old tills.
#
# Usage: ./scripts/upgrade-till.sh   (NETWORK, ADMIN as in deploy.sh)
set -euo pipefail
cd "$(dirname "$0")/.."
NETWORK="${NETWORK:-testnet}"
# Identities created before the rename are called tillfront-admin.
if [ -z "${ADMIN:-}" ]; then
  ADMIN=mallow-admin
  if ! stellar keys address mallow-admin >/dev/null 2>&1 && stellar keys address tillfront-admin >/dev/null 2>&1; then
    ADMIN=tillfront-admin
  fi
fi
OUT="deployments/$NETWORK.json"
FACTORY=$(node -e "console.log(require('./$OUT').factory)")

NEW=$(stellar contract upload --network "$NETWORK" --source-account "$ADMIN" --wasm wasm/tillfront_till.wasm)
echo "till_wasm_hash=$NEW"
CONFIG=$(stellar contract invoke --network "$NETWORK" --source-account "$ADMIN" --id "$FACTORY" --send no -- config)
NEW_CONFIG=$(node -e "const c=JSON.parse(process.argv[1]);c.till_wasm_hash=process.argv[2];console.log(JSON.stringify(c))" "$CONFIG" "$NEW")
stellar contract invoke --network "$NETWORK" --source-account "$ADMIN" --id "$FACTORY" -- set_config --config "$NEW_CONFIG" >/dev/null

node -e "
const fs=require('fs');const p='$OUT';const d=JSON.parse(fs.readFileSync(p,'utf8'));
if (d.tillWasmHash !== '$NEW') d.previousTillWasmHashes=[...new Set([...(d.previousTillWasmHashes||[]),d.tillWasmHash])];
d.tillWasmHash='$NEW';d.periodSecs=JSON.parse(process.argv[1]).period_secs;
fs.writeFileSync(p,JSON.stringify(d,null,2)+'\n');" "$NEW_CONFIG"
echo "Factory now deploys $NEW"
