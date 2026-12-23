import type { Order } from "../../../server/src/commerce/model";

/** Storefront sales for the last `days` local days, from verified payments. */
export function salesSummary(orders: Order[], days: number, today = new Date()) {
  const dates = Array.from(
    { length: days },
    (_, i) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - days + i + 1),
  );
  const step = days === 90 ? 7 : days === 30 ? 3 : 1;
  const bars = Array<bigint>(Math.ceil(days / step)).fill(0n);
  const products = new Map<string, { id: string; name: string; quantity: number; cents: number }>();
  let net = 0n,
    refunds = 0n,
    qr = 0n,
    count = 0,
    units = 0;
  for (const o of orders) {
    const p = o.payment;
    if (!p || p.timestamp < dates[0].getTime() || BigInt(p.amount) !== BigInt(o.cents) * 100000n) continue;
    refunds += BigInt(p.refunded);
    const revenue = BigInt(p.amount) + BigInt(p.tip) - BigInt(p.refunded);
    // Nothing was sold in the end, so it can't lower the average or top the products.
    if (revenue <= 0n) continue;
    if (o.channel === "qr") qr += revenue;
    bars[Math.floor((dates.filter((d) => d.getTime() <= p.timestamp).length - 1) / step)] += revenue;
    net += revenue;
    count++;
    for (const l of o.lines) {
      const item = products.get(l.id) ?? { id: l.id, name: l.name, quantity: 0, cents: 0 };
      item.quantity += l.quantity;
      item.cents += l.quantity * l.cents;
      units += l.quantity;
      products.set(l.id, item);
    }
  }
  const top = [...products.values()].sort((a, b) => b.cents - a.cents);
  return { dates, step, bars, top, net, refunds, qr, count, units };
}
