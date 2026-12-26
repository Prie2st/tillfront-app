#!/usr/bin/env bash
# End-to-end run of the whole product on a deployed network, printing a link
# for every transaction. Uses stellar CLI identities:
#   ADMIN (default mallow-admin), LP, CUSTOMER, MERCHANT (default: see below).
# Requires LP and CUSTOMER to hold the deployment's token, and MERCHANT to
# have a trustline to it (classic assets) so it can receive the advance.
#
#   PERIOD_OVERRIDE=60 ./scripts/smoke.sh   # make new tills use 60 s periods (quick demo)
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
LP="${LP:-$ADMIN}"
CUSTOMER="${CUSTOMER:-$ADMIN}"
MERCHANT="${MERCHANT:-mallow-merchant}"
DEP="deployments/$NETWORK.json"
U=10000000 # 1 USDC (7 decimals)

get() { node -e "console.log(JSON.parse(require('fs').readFileSync('$DEP','utf8'))['$1'])"; }
TOKEN=$(get token); CAPITAL=$(get capital); FACTORY=$(get factory)
addr() { stellar keys address "$1"; }
LP_ADDR=$(addr "$LP"); CUSTOMER_ADDR=$(addr "$CUSTOMER"); MERCHANT_ADDR=$(addr "$MERCHANT")

LOG="deployments/$NETWORK-smoke.log"
: > "$LOG"
step() { printf '\n== %s\n' "$*" | tee -a "$LOG"; }
# call <source identity> <contract> <fn> [args...]  -> prints result, logs tx link
call() {
  local src=$1 id=$2; shift 2
  local out
  out=$(stellar contract invoke --network "$NETWORK" --source-account "$src" --id "$id" -- "$@" 2>&1) || { echo "$out"; exit 1; }
  echo "$out" | grep -oE 'https://stellar.expert/explorer/[a-z]+/tx/[0-9a-f]+' | tail -1 | sed "s|^|   $1: |" | tee -a "$LOG" || true
  echo "$out" | tail -1
}
view() { stellar contract invoke --network "$NETWORK" --source-account "$ADMIN" --send=no --id "$1" -- "${@:2}" 2>/dev/null | tail -1; }
usdc() { node -e "console.log((Number(String($1).replace(/\"/g,''))/1e7).toFixed(2)+' USDC')"; }

if [ -n "${PERIOD_OVERRIDE:-}" ]; then
  step "Admin: new tills use ${PERIOD_OVERRIDE}s sales periods"
  CFG=$(stellar contract invoke --network "$NETWORK" --source-account "$ADMIN" --send=no --id "$FACTORY" -- config 2>/dev/null | tail -1 \
    | node -e "const c=JSON.parse(require('fs').readFileSync(0,'utf8'));c.period_secs=Number(process.argv[1]);console.log(JSON.stringify(c))" "$PERIOD_OVERRIDE")
  call "$ADMIN" "$FACTORY" set_config --config "$CFG" >/dev/null
fi
PERIOD=$(view "$FACTORY" config | node -e "console.log(JSON.parse(require('fs').readFileSync(0,'utf8')).period_secs)")

step "Merchant gets a till"
TILL=$(view "$FACTORY" till_of --merchant "$MERCHANT_ADDR" | tr -d '"')
if [ -z "$TILL" ] || [ "$TILL" = "null" ]; then
  TILL=$(call "$MERCHANT" "$FACTORY" create_till --merchant "$MERCHANT_ADDR" | tail -1 | tr -d '"')
fi
echo "   till: $TILL (period ${PERIOD}s)" | tee -a "$LOG"

step "Lender deposits 100 USDC into the Capital vault"
call "$LP" "$CAPITAL" deposit --lp "$LP_ADDR" --amount $((100*U)) >/dev/null

ORDER=$(( $(date +%s) % 1000000 * 10 ))
step "Customer pays order $ORDER (20 USDC)"
call "$CUSTOMER" "$TILL" pay --payer "$CUSTOMER_ADDR" --order_id $ORDER --amount $((20*U)) >/dev/null
echo "   waiting one sales period (${PERIOD}s) so the till has 2 active periods..." | tee -a "$LOG"
sleep $((PERIOD + 10))
step "Customer pays order $((ORDER+1)) (20 USDC)"
call "$CUSTOMER" "$TILL" pay --payer "$CUSTOMER_ADDR" --order_id $((ORDER+1)) --amount $((20*U)) >/dev/null

LIMIT=$(view "$CAPITAL" limit --till "$TILL" | tr -d '"')
step "Advance limit is $(usdc "$LIMIT"); merchant draws it"
call "$MERCHANT" "$CAPITAL" request_advance --till "$TILL" --amount "$LIMIT" >/dev/null
echo "   owed: $(usdc "$(view "$CAPITAL" owed --till "$TILL")")" | tee -a "$LOG"

step "Customer pays order $((ORDER+2)) (30 USDC): 10% goes to the vault"
R=$(call "$CUSTOMER" "$TILL" pay --payer "$CUSTOMER_ADDR" --order_id $((ORDER+2)) --amount $((30*U)) | tail -1)
echo "   repaid from this sale: $(usdc "$R"); owed now $(usdc "$(view "$CAPITAL" owed --till "$TILL")")" | tee -a "$LOG"

step "Customer sends 10 USDC straight to the till (plain transfer), keeper-style sync splits it"
call "$CUSTOMER" "$TOKEN" transfer --from "$CUSTOMER_ADDR" --to "$TILL" --amount $((10*U)) >/dev/null
call "$ADMIN" "$TILL" sync >/dev/null
echo "   owed now $(usdc "$(view "$CAPITAL" owed --till "$TILL")")" | tee -a "$LOG"

step "Merchant keeps 5 USDC liquid; the rest goes into the Blend pool"
call "$MERCHANT" "$TILL" set_keep_idle --keep_idle $((5*U)) >/dev/null
call "$ADMIN" "$TILL" rebalance >/dev/null
echo "   idle $(usdc "$(view "$TILL" idle)"), invested $(usdc "$(view "$TILL" invested)")" | tee -a "$LOG"

step "Merchant withdraws 10 USDC (pulled back from the pool as needed)"
call "$MERCHANT" "$TILL" withdraw --to "$MERCHANT_ADDR" --amount $((10*U)) >/dev/null
echo "   till balance $(usdc "$(view "$TILL" balance)"); vault total assets $(usdc "$(view "$CAPITAL" total_assets)")" | tee -a "$LOG"

step "Done. Transaction links saved to $LOG"
