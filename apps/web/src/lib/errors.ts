// Contract error codes (see TillError / CapitalError in the contracts).
const TILL_ERRORS: Record<number, string> = {
  1: "Enter an amount above zero.",
  2: "This order was already paid.",
  3: "Not enough funds in the till.",
  7: "There's no payment with that order number.",
  8: "That's more than what's left to refund on this order.",
};
const CAPITAL_ERRORS: Record<number, string> = {
  1: "Enter an amount above zero.",
  3: "This till isn't registered with Mallow.",
  5: "You already have an open advance.",
  6: "There's no open advance.",
  7: "That's above your advance limit.",
  8: "The shared pot doesn't have that much cash right now. Try a smaller amount.",
  9: "That's more than your lending balance.",
  10: "This till is blocked from new advances.",
  11: "That's more than what's owed.",
};

const SWAP_ERRORS: Record<number, string> = {
  1: "Enter an amount above zero.",
  2: "The testnet USDC swap is out of funds right now. Try a smaller amount.",
};

export type ErrorSource = "till" | "capital" | "swap" | "other" | "passkey" | "wallet" | "load" | "transfer" | "faucet";

const fallback: Partial<Record<ErrorSource, string>> = {
  passkey: "We couldn’t confirm your passkey.",
  wallet: "We couldn’t connect to your wallet.",
  load: "The latest information is unavailable.",
  transfer: "We couldn’t confirm the transfer.",
  faucet: "Test USDC is temporarily unavailable.",
};

// Only display our own copy. SDK messages can contain addresses, URLs, and transaction details.
export function explain(error: unknown, source: ErrorSource = "other"): string {
  const msg = error instanceof Error ? error.name + " " + error.message : typeof error === "string" ? error : "";
  const code = msg.match(/Error\(Contract, #(\d+)\)/)?.[1];
  if (code) {
    const table = source === "till" ? TILL_ERRORS : source === "capital" ? CAPITAL_ERRORS : source === "swap" ? SWAP_ERRORS : null;
    const reason = table?.[Number(code)];
    if (reason) return reason;
  }

  if (/walletprovenance|birth provenance|birth claim|no matching recent wallet creation/i.test(msg))
    return "We couldn’t find a verified record of this wallet.";
  if (/indexer|history is unavailable/i.test(msg))
    return source === "passkey" ? "Wallet verification is temporarily unavailable." : "Activity history is temporarily unavailable.";
  if (/different credential|walletownership|linked to another wallet|not the wallet's/i.test(msg))
    return "This passkey couldn’t verify ownership of the wallet.";
  if (/no passkey wallet|smart account contract not found/i.test(msg))
    return "We couldn’t find a wallet for this passkey.";
  if (/\bRP ID\b/i.test(msg)) return "This browser can’t use a passkey from another address. Open the site where you created it.";
  if (/notallowed|abort|cancel|user rejected|user denied/i.test(msg))
    return source === "passkey" ? "Your passkey request was cancelled or timed out." : "The request was cancelled.";
  if (source === "passkey" && /not supported|notsupported|publickeycredential/i.test(msg))
    return "This browser doesn’t support passkeys.";
  if (/fee sponsor|fee sponsoring|relayer unavailable/i.test(msg)) return "Fee sponsorship is unavailable right now.";
  if (/already sent recently/i.test(msg)) return "You recently received test USDC. Please wait a few minutes.";
  if (/too many requests|rate limit|\b429\b/i.test(msg)) return "Too many requests. Please wait a moment.";
  if (/reserve saved/i.test(msg)) return "Your reserve was saved, but the funds couldn’t be moved yet.";
  if (/too small to redeem/i.test(msg)) return "That amount is too small to withdraw.";
  if (/trustline|enable USDC/i.test(msg)) return "This wallet needs USDC enabled first.";
  if (/balance is not sufficient|insufficient|not enough (balance|funds)/i.test(msg)) return "There aren’t enough funds.";
  if (/hasn.t attested/i.test(msg)) return "Circle hasn’t confirmed the transfer yet.";
  if (/no EVM wallet/i.test(msg)) return "No compatible wallet was found in this browser.";
  if (/faucet|friendbot|test usdc is temporarily unavailable/i.test(msg)) return "Test USDC is temporarily unavailable.";
  if (/failed to fetch|fetch failed|networkerror|network error|load failed|offline/i.test(msg))
    return "We couldn’t reach the network. Check your connection.";
  if (/timeout|timed out/i.test(msg)) return "The request timed out.";
  if (/transaction rejected/i.test(msg)) return "The network rejected the transaction.";
  return fallback[source] ?? "We couldn’t confirm the transaction.";
}
