// Where the current signature is: waiting for the person, or on its way.
// Wallets report it here so any screen can explain the wait.
import { signal } from "./signal";

/** "sending" is for demo wallets, which sign without asking. */
export type Stage = "approve" | "approved" | "sending" | null;
export const stage = signal<Stage>(null);

let cancel: (() => void) | undefined;
let cancelled = false;

/** Runs a wallet prompt. `abort` closes it, if the wallet allows that. */
export async function approving<T>(prompt: () => Promise<T>, abort?: () => void): Promise<T> {
  cancel = abort;
  cancelled = false;
  stage.set("approve");
  try {
    const result = await prompt();
    stage.set("approved");
    return result;
  } catch (e) {
    stage.set(null);
    throw e;
  } finally {
    cancel = undefined;
  }
}

export const canCancel = () => !!cancel;
export function cancelPrompt() {
  cancelled = true;
  cancel?.();
}
/** True once after the person used our own cancel button, which needs no error. */
export function tookCancel() {
  const was = cancelled;
  cancelled = false;
  return was;
}
