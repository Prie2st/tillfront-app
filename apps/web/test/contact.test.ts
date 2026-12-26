import test from "node:test";
import assert from "node:assert/strict";
import { contactLink } from "../src/lib/contact";

test("contact links open the right app with the order number and nothing private", () => {
  const wa = new URL(contactLink({ kind: "whatsapp", value: "+2348012345678" }, "#255252"));
  assert.equal(wa.origin + wa.pathname, "https://wa.me/2348012345678");
  assert.equal(wa.searchParams.get("text"), "Hi, I have a question about order #255252.");
  assert.equal(contactLink({ kind: "phone", value: "+2348012345678" }, "#255252"), "tel:+2348012345678");
  const mail = contactLink({ kind: "email", value: "hello+shop@example.com" }, "#255252");
  assert.ok(mail.startsWith("mailto:hello%2Bshop@example.com?subject=Order%20%23255252&body="));
  assert.match(decodeURIComponent(contactLink({ kind: "email", value: "a@b.co" })), /question about your shop/);
});
