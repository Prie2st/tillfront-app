import deployment from "../../../../deployments/testnet.json";

export const NETWORK_PASSPHRASE = "Test SDF Network ; September 2015";
export const RPC_URL = import.meta.env.VITE_RPC_URL ?? "https://soroban-testnet.stellar.org";
export const HORIZON_URL = "https://horizon-testnet.stellar.org";
export const FRIENDBOT_URL = "https://friendbot.stellar.org";
export const EXPLORER_TX = "https://stellar.expert/explorer/testnet/tx/";
export const EXPLORER_CONTRACT = "https://stellar.expert/explorer/testnet/contract/";

export const DEPLOYMENT = deployment as {
  network: string;
  admin: string;
  token: string;
  pool: string;
  capital: string;
  factory: string;
  periodSecs: number;
  tokenKind: string;
  /** Cross-chain deposits through Circle CCTP (see scripts/deploy-cctp.sh). */
  /** Reflector fiat exchange-rate oracle (SEP-40, USD base). */
  fxOracle?: string;
  startLedger: number;
  cctp?: {
    domain: number;
    forwarder: string;
    messageTransmitter: string;
    tokenMessengerMinter: string;
    /** The USDC that CCTP mints on Stellar. */
    usdc: string;
    /** Testnet-only 1:1 swap into the till token; null when it is the same token. */
    swap: string | null;
  };
  capitalConfig: {
    fee_bps: number;
    repay_bps: number;
    limit_bps: number;
    window_periods: number;
    min_active_periods: number;
    max_advance: string;
  };
};
