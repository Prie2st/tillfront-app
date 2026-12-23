import test from "node:test";
import assert from "node:assert/strict";
import { approving, canCancel, cancelPrompt, stage, tookCancel } from "../src/lib/approval";

test("a prompt reports its wait, and only our own cancel is silent", async () => {
  let finish!: () => void;
  const ok = approving(() => new Promise<void>((r) => (finish = r)));
  assert.equal(stage.get(), "approve");
  assert.equal(canCancel(), false);
  finish();
  await ok;
  assert.equal(stage.get(), "approved");
  assert.equal(tookCancel(), false);

  let abort!: () => void;
  const stopped = approving(() => new Promise<void>((_, no) => (abort = () => no(new Error("aborted")))), () => abort());
  assert.equal(canCancel(), true);
  cancelPrompt();
  await assert.rejects(stopped);
  assert.equal(stage.get(), null);
  assert.equal(tookCancel(), true);
  assert.equal(tookCancel(), false);

  await assert.rejects(approving(() => Promise.reject(new Error("denied"))));
  assert.equal(tookCancel(), false);
});
