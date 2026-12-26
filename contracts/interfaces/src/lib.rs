//! Shared types and cross-contract interfaces for Mallow.
//!
//! * [`blend`] mirrors the part of the Blend v2 lending pool interface that a
//!   Till uses to earn yield on idle balances. Field names and types were read
//!   from the live testnet pool spec (`stellar contract info interface`), and
//!   must stay byte-compatible with it.
//! * [`CapitalInterface`] and [`TillInterface`] are the calls the Till and the
//!   Capital vault make to each other.
#![no_std]

use soroban_sdk::{contractclient, contracttype, Address, Env};

/// Basis-point denominator (10_000 = 100%).
pub const BPS: i128 = 10_000;

pub mod blend {
    use soroban_sdk::{contractclient, contracttype, Address, Env, Map, Vec};

    /// Blend request types (see Blend v2 `RequestType`).
    pub const REQUEST_SUPPLY: u32 = 0;
    pub const REQUEST_WITHDRAW: u32 = 1;

    /// Blend's b_rate / d_rate use 12 decimals.
    pub const RATE_SCALAR: i128 = 1_000_000_000_000;

    #[contracttype]
    #[derive(Clone, Debug, Eq, PartialEq)]
    pub struct Request {
        pub address: Address,
        pub amount: i128,
        pub request_type: u32,
    }

    #[contracttype]
    #[derive(Clone, Debug, Eq, PartialEq)]
    pub struct Positions {
        pub collateral: Map<u32, i128>,
        pub liabilities: Map<u32, i128>,
        pub supply: Map<u32, i128>,
    }

    #[contracttype]
    #[derive(Clone, Debug, Eq, PartialEq)]
    pub struct ReserveConfig {
        pub c_factor: u32,
        pub decimals: u32,
        pub enabled: bool,
        pub index: u32,
        pub l_factor: u32,
        pub max_util: u32,
        pub r_base: u32,
        pub r_one: u32,
        pub r_three: u32,
        pub r_two: u32,
        pub reactivity: u32,
        pub supply_cap: i128,
        pub util: u32,
    }

    #[contracttype]
    #[derive(Clone, Debug, Eq, PartialEq)]
    pub struct ReserveData {
        pub b_rate: i128,
        pub b_supply: i128,
        pub backstop_credit: i128,
        pub d_rate: i128,
        pub d_supply: i128,
        pub ir_mod: i128,
        pub last_time: u64,
    }

    #[contracttype]
    #[derive(Clone, Debug, Eq, PartialEq)]
    pub struct Reserve {
        pub asset: Address,
        pub config: ReserveConfig,
        pub data: ReserveData,
        pub scalar: i128,
    }

    /// The subset of the Blend v2 pool we call.
    #[contractclient(name = "BlendPoolClient")]
    pub trait BlendPool {
        fn submit(
            env: Env,
            from: Address,
            spender: Address,
            to: Address,
            requests: Vec<Request>,
        ) -> Positions;
        fn get_positions(env: Env, address: Address) -> Positions;
        fn get_reserve(env: Env, asset: Address) -> Reserve;
    }
}

/// Sales history a Till reports to the Capital vault for underwriting.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SalesStats {
    /// Sum of sales over the requested window of periods (including the current one).
    pub total: i128,
    /// Number of periods in the window that had at least one sale.
    pub active_periods: u32,
    /// Index of the current period (`ledger timestamp / period length`).
    pub current_period: u64,
}

/// Calls the Till makes into the Capital vault.
#[contractclient(name = "CapitalClient")]
pub trait CapitalInterface {
    /// Amount the till still owes on its open advance (0 if none).
    fn owed(env: Env, till: Address) -> i128;
    /// Share of each incoming payment that goes to repayment, in basis points.
    fn repay_bps(env: Env) -> u32;
    /// Called by a registered till right after it transferred `amount` to the vault.
    fn record_repayment(env: Env, till: Address, amount: i128);
    /// Called by the factory when it deploys a new till.
    fn register_till(env: Env, till: Address);
}

/// Calls the Capital vault makes into a Till.
#[contractclient(name = "TillClient")]
pub trait TillInterface {
    fn merchant(env: Env) -> Address;
    fn sales_stats(env: Env, window: u32) -> SalesStats;
}
