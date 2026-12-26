import type { Contact } from "../../../server/src/commerce/model";
export type { Contact };

/** Opens the customer's own app with the order number filled in. Never includes the private order link. */
export function contactLink({ kind, value }: Contact, order?: string) {
  const text = "Hi, I have a question about " + (order ? "order " + order : "your shop") + ".";
  if (kind === "whatsapp") return "https://wa.me/" + value.replace(/\D/g, "") + "?text=" + encodeURIComponent(text);
  if (kind === "phone") return "tel:" + value;
  const [name, host] = value.split("@");
  return (
    "mailto:" + encodeURIComponent(name) + "@" + host +
    "?subject=" + encodeURIComponent(order ? "Order " + order : "A question about your shop") +
    "&body=" + encodeURIComponent(text)
  );
}
