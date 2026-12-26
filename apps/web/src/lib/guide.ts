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
      question: "How do I invest?",
      steps: [
        "On Portfolio, choose Deposit.",
        "If your wallet is empty, choose Add $25 in test USDC.",
        "Enter an amount, or choose Use full amount, then confirm.",
      ],
      note: `Your deposit joins a shared vault that funds cash advances for shops. Each shop pays a flat ${t.fee} fee, and lenders share it. If a shop never repays, lenders share that loss.`,
      show: { to: "/lend", at: "deposit" },
    },
    {
      question: "How do I cash out or leave?",
      steps: [
        "On Portfolio, choose Withdraw.",
        "Enter part of your balance, or choose Use full amount to leave completely.",
        "Confirm. The money goes straight to your wallet.",
      ],
      note: "There’s no lock-in and no exit fee. " + testMoney,
      show: { to: "/lend", at: "cash-out" },
    },
    {
      question: "Why can’t I withdraw everything?",
      steps: [
        "Some of the vault may be lent to shops. Only the cash that’s left can be withdrawn.",
        "Available to withdraw shows how much you can take now.",
        "More frees up each time a shop makes a sale and repays.",
      ],
      show: { to: "/lend", at: "available" },
    },
    {
      question: "How much have I earned?",
      steps: [
        "On Portfolio, open the Earnings tab.",
        "Net earnings is what you hold plus what you withdrew, less what you deposited.",
      ],
      note: "Your balance grows as shops repay. There’s nothing to claim.",
      show: { to: "/lend", at: "earned" },
    },
    {
      question: "Who is my money helping?",
      steps: [
        "Businesses lists shops that use Mallow and their sales.",
        "Activity shows every advance and repayment. Choose Vault activity to see them all.",
      ],
      note: "You fund the shared vault, not one shop.",
      show: { to: "/lend?view=businesses", at: "businesses" },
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
    { to: "/lend", at: "deposit", title: "Invest", text: `${t.press} Deposit to fund cash advances for shops and share their ${t.fee} fee. If your wallet is empty, choose Add $25 in test USDC first.` },
    { to: "/lend", at: "cash-out", title: "Cash out or leave", text: `${t.press} Withdraw to take money back. Choose Use full amount to leave completely. The button stays grey until you deposit.` },
    { to: "/lend", at: "earned", title: "See what you’ve earned", text: `${t.press} Earnings to compare what you put in with what you have now. There’s nothing to claim. It’s already in your balance.` },
    { to: "/lend", at: "nav-businesses", title: "See the shops", text: `${t.press} Businesses to see shops that use Mallow and what they sell.` },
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
