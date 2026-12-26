#!/usr/bin/env bash
# Adds cross-chain deposits (Circle CCTP) to an existing deployment.
#
# Circle's CCTP contracts on Stellar are Circle's; we only record their
# addresses. On testnet, CCTP mints Circle's test USDC while our tills use the
# token in deployments/<network>.json, so this also deploys the USDC swap
# (contracts/usdc_swap) and funds its reserve from the admin account. On
# mainnet both are the same USDC and the swap is not needed.
#
# Usage: ./scripts/deploy-cctp.sh
# Environment (all optional):
#   NETWORK        testnet (default)
#   ADMIN          stellar CLI identity (default: mallow-admin)
#   SWAP_RESERVE   till tokens to put in the swap, in stroops (default 400000000 = 40 USDC)
# Addresses: https://developers.circle.com/cctp/references/stellar-contracts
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
SWAP_RESERVE="${SWAP_RESERVE:-400000000}"
OUT="deployments/$NETWORK.json"
[ "$NETWORK" = testnet ] || { echo "Only testnet is set up here."; exit 1; }
[ -f "$OUT" ] || { echo "Run scripts/deploy.sh first."; exit 1; }

# Circle CCTP V2 on Stellar testnet (domain 27).
FORWARDER=CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ
TRANSMITTER=CBJ6MTCKKZG73PMDZCJMSFRD7DQEMI4FKDH7CGDSV4W6FHCRBCQAVVJY
MESSENGER=CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP
CCTP_USDC=$(stellar contract id asset --network "$NETWORK" --asset "USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5")

TOKEN=$(node -e "console.log(require('./$OUT').token)")
ADMIN_ADDR=$(stellar keys address "$ADMIN")
say() { printf '\n== %s\n' "$*"; }

if [ ! -f wasm/tillfront_usdc_swap.wasm ]; then bash scripts/build.sh >/dev/null; fi

if [ "$CCTP_USDC" = "$TOKEN" ]; then
  SWAP=""
  say "The till token is Circle's USDC: no swap needed"
else
  say "Deploying USDC swap ($CCTP_USDC -> $TOKEN)"
  SWAP=$(stellar contract deploy --network "$NETWORK" --source-account "$ADMIN" \
    --wasm wasm/tillfront_usdc_swap.wasm --alias mallow-usdc-swap \
    -- --admin "$ADMIN_ADDR" --from "$CCTP_USDC" --to "$TOKEN")
  echo "swap=$SWAP"
  say "Funding the swap reserve ($SWAP_RESERVE)"
  stellar contract invoke --network "$NETWORK" --source-account "$ADMIN" --id "$TOKEN" -- \
    transfer --from "$ADMIN_ADDR" --to "$SWAP" --amount "$SWAP_RESERVE" >/dev/null
fi

node -e "
const fs=require('fs');const p='$OUT';const d=JSON.parse(fs.readFileSync(p,'utf8'));
d.cctp={domain:27,forwarder:'$FORWARDER',messageTransmitter:'$TRANSMITTER',tokenMessengerMinter:'$MESSENGER',usdc:'$CCTP_USDC',swap:'$SWAP'||null};
fs.writeFileSync(p,JSON.stringify(d,null,2)+'\n');"
say "Done -> $OUT"
node -e "console.log(require('./$OUT').cctp)"
