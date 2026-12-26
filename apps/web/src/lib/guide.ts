import type { WorkspaceName } from "./workspaces";

/**
 * One place the guide points at. `at` matches a data-guide attribute. A `must`
 * stop can't be passed with Next, because nothing after it exists yet.
 */
export type Stop = { to: string; at: string; title: string; text: string; must?: boolean };
/** A question, how to do it, and where. */
export type Topic = { question: string; steps: string[]; note?: string; show: { to: string; at: string } };

/** `press` is Click or Tap, whichever suits the device. */
export type Terms = { fee: string; share: string; periods: string; press: string };

const testMoney = "This is test money. It has no real value and can’t be sent to a bank.";

export const topics = (t: Terms): Record<WorkspaceName, Topic[]> => ({
  lender: [
    {
      question: "How do I lend to shops?",
      steps: [
        "On My money, choose Add money.",
        "If your wallet is empty, choose Get $25 in test USDC.",
        "Enter an amount and confirm.",
      ],
      note: `Your money joins a vault you share with other lenders. Shops borrow from it and pay back a flat ${t.fee} fee, which lenders share. If a shop never pays back, lenders share that loss.`,
      show: { to: "/lend", at: "deposit" },
    },
    {
      question: "How do I get my money back?",
      steps: [
        "On My money, choose Cash out.",
        "Enter an amount, or choose Use full amount to stop lending.",
        "Confirm. The money goes straight to your wallet.",
      ],
      note: "There’s no lock-in and no exit fee. " + testMoney,
      show: { to: "/lend", at: "cash-out" },
    },
    {
      question: "Why can’t I cash out everything?",
      steps: [
        "Some of the money may be lent to shops. You can take out what’s left in the vault.",
        "You can cash out now shows how much that is.",
        "More frees up each time a shop makes a sale and pays back.",
      ],
      show: { to: "/lend", at: "available" },
    },
    {
      question: "How much have I earned?",
      steps: [
        "On My money, look at Earned so far.",
        "It’s already in your balance. There’s nothing to claim.",
      ],
      note: "It grows only when shops borrow and pay back, so it can stay at $0.00 for a while.",
      show: { to: "/lend", at: "earned" },
    },
    {
      question: "Can I choose which shop to help?",
      steps: [
        "No. You lend to the vault, and any shop with regular sales can borrow from it.",
        "Vault lists them, and shows who still owes money.",
      ],
      note: "To follow every loan and payment, open Activity and choose Everyone.",
      show: { to: "/lend?view=vault", at: "businesses" },
    },
  ],
  seller: [
    {
      question: "How do I take a payment?",
      steps: [
        "On My till, choose New sale and enter the amount.",
        "Your customer scans the QR code and pays.",
        "The screen confirms it. The money is in your till.",
      ],
      show: { to: "/merchant", at: "new-sale" },
    },
    {
      question: "How do I sell online?",
      steps: [
        "Open Store and confirm it’s you.",
        "Name your shop, then add products.",
        "Choose Publish shop, then share its link.",
      ],
      note: "In Edit shop you can also add a WhatsApp number, phone or email so customers can reach you.",
      show: { to: "/merchant?view=store", at: "store" },
    },
    {
      question: "How do I handle an order?",
      steps: [
        "Open Store, then Orders. A number shows how many are waiting.",
        "Open an order to see its items and any note.",
        "Choose Mark ready for pickup, then Complete order once it’s collected.",
      ],
      show: { to: "/merchant?view=store&tab=Orders", at: "store" },
    },
    {
      question: "How do I get my money out?",
      steps: [
        "On My till, choose Withdraw.",
        "Enter an amount, or choose Use full amount.",
        "Confirm. The money moves from your till to your wallet.",
      ],
      note: testMoney,
      show: { to: "/merchant", at: "withdraw" },
    },
    {
      question: "How do I refund a customer?",
      steps: ["Open Activity and choose the sale.", "Choose Refund payment.", "Enter part of it or the full amount, then confirm."],
      show: { to: "/merchant?view=activity", at: "activity" },
    },
    {
      question: "How do I get a cash advance?",
      steps: [
        `Make sales in at least ${t.periods} sales periods to unlock one.`,
        "Open Advances, choose Take an advance and enter an amount.",
        `${t.share} of each sale then repays it automatically.`,
      ],
      note: `The fee is a flat ${t.fee}. You can also repay early from your wallet.`,
      show: { to: "/merchant?view=advance", at: "advance" },
    },
    {
      question: "How do I earn on money I’m not using?",
      steps: [
        "On My till, open the Earnings tab and choose Manage earnings.",
        "Set how much to keep in your till. The rest earns interest in Blend.",
        "Withdraw as usual. Mallow brings the money back for you.",
      ],
      show: { to: "/merchant", at: "earnings" },
    },
  ],
});

/** Every seller screen shows this until the till exists, so any guide starts here. */
export const openTill = (t: Terms): Stop => ({
  to: "/merchant",
  at: "open-till",
  title: "Start here",
  text: `${t.press} Open my till. It takes a few seconds, and your device may ask you to approve it. Then I’ll show you around.`,
  must: true,
});

/** The short walk around each workspace. Every stop is on its first page and says what to press. */
export const tours = (t: Terms): Record<WorkspaceName, Stop[]> => ({
  lender: [
    { to: "/lend", at: "deposit", title: "Lend to shops", text: `${t.press} Add money. Shops borrow it and pay back a ${t.fee} fee, which you share with other lenders. If your wallet is empty, choose Get $25 in test USDC first.` },
    { to: "/lend", at: "cash-out", title: "Get your money back", text: `${t.press} Cash out to take out some or all of it. The button stays grey until you add money.` },
    { to: "/lend", at: "nav-lend", title: "See the vault", text: `${t.press} Vault to see everyone’s money together, and which shops still owe some of it.` },
    { to: "/lend", at: "guide", title: "Need help later?", text: `${t.press} Guide for answers to common questions, or to take this tour again.` },
  ],
  seller: [
    { to: "/merchant", at: "new-sale", title: "Take a payment", text: `${t.press} New sale and type an amount. Your customer scans the QR code to pay.` },
    { to: "/merchant", at: "withdraw", title: "Get your money out", text: `Your sales land in this till. ${t.press} Withdraw to move them to your wallet. The button stays grey until you make a sale.` },
    { to: "/merchant", at: "nav-store", title: "Sell online", text: `${t.press} Store to build your shop page. Add products, then share the link with customers.` },
    { to: "/merchant", at: "nav-advance", title: "Get a cash advance", text: `${t.press} Advances to borrow against your sales. Regular sales unlock it, and ${t.share} of each sale repays it.` },
    { to: "/merchant", at: "guide", title: "Need help later?", text: `${t.press} Guide for answers to common questions, or to take this tour again.` },
  ],
});

type Box = { top: number; left: number; width: number; height: number };
const gap = 14, edge = 16;

/** Puts the card beside, under or over what it describes, always fully on screen. */
export function placeCard(target: Box | null, card: { width: number; height: number }, view: { width: number; height: number }) {
  const fit = (value: number, size: number, room: number) => Math.max(edge, Math.min(value, room - size - edge));
  if (!target) return { left: fit((view.width - card.width) / 2, card.width, view.width), top: fit(view.height, card.height, view.height) };
  const right = target.left + target.width + gap;
  // Sidebar items: beside them, so the list stays visible.
  if (target.left < 260 && target.width < 280 && view.width > 800 && right + card.width + edge <= view.width)
    return { left: right, top: fit(target.top - 8, card.height, view.height) };
  const left = fit(target.left + target.width / 2 - card.width / 2, card.width, view.width);
  const below = target.top + target.height + gap;
  if (below + card.height + edge <= view.height) return { left, top: below };
  return { left, top: fit(target.top - gap - card.height, card.height, view.height) };
}

export const guideKey = (workspace: WorkspaceName) => "mallow.guide." + workspace;

/** Someone with a new wallet is new here, even on a browser that has shown the tours before. */
export function forgetTours() {
  for (const workspace of ["seller", "lender"] as const) {
    try {
      localStorage.removeItem(guideKey(workspace));
    } catch {
      /* Nothing was saved. */
    }
  }
}
