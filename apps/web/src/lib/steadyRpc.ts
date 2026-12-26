// The Stellar SDK, the contract clients and the passkey kit all call fetch
// themselves, so this is the one place that covers every one of them.
import { RPC_URL } from "./config";
import { steadyFetch } from "./steadyFetch";

window.fetch = steadyFetch(window.fetch.bind(window), RPC_URL);
