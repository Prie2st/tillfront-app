import type { WorkspaceName } from "./workspaces";

/** One place the guide points at. `at` matches a data-guide attribute. */
export type Stop = { to: string; at: string; title: string; text: string };
/** A question, how to do it, and where. */
export type Topic = { question: string; steps: string[]; note?: string; show: { to: string; at: string } };

export type Terms = { fee: string; share: string; periods: string };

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

/** The short walk around each workspace. Every stop is on its first page. */
export const tours = (t: Terms): Record<WorkspaceName, Stop[]> => ({
  lender: [
    { to: "/lend", at: "balance", title: "Your investment", text: "This is what your share of the vault is worth now. It grows as shops pay their fees, and can fall if a shop never repays." },
    { to: "/lend", at: "deposit", title: "Put money in", text: `Deposit to fund cash advances for shops. You share the ${t.fee} fee they pay. No money yet? You can add free test dollars there.` },
    { to: "/lend", at: "cash-out", title: "Cash out or leave", text: "Withdraw takes your money back to your wallet. Choose part of it, or Use full amount to leave completely. It turns on once you’ve deposited." },
    { to: "/lend", at: "earned", title: "See what you’ve earned", text: "Earnings compares what you put in with what you have now. There’s nothing to claim. It’s already in your balance." },
    { to: "/lend", at: "nav-businesses", title: "See the shops", text: "Businesses lists shops that use Mallow. Activity shows deposits, advances and repayments." },
    { to: "/lend", at: "guide", title: "Come back any time", text: "Guide answers common questions and shows you where to tap." },
  ],
  seller: [
    { to: "/merchant", at: "balance", title: "Your till", text: "Your sales land here first. Only you can move the money out." },
    { to: "/merchant", at: "new-sale", title: "Take a payment", text: "Enter an amount and let your customer scan the QR code." },
    { to: "/merchant", at: "withdraw", title: "Get your money out", text: "Withdraw moves money from your till to your wallet, in part or in full." },
    { to: "/merchant", at: "nav-store", title: "Sell online", text: "Build a shop page, share its link and manage pickup orders." },
    { to: "/merchant", at: "nav-advance", title: "Get a cash advance", text: `Regular sales unlock one. ${t.share} of each sale then repays it.` },
    { to: "/merchant", at: "guide", title: "Come back any time", text: "Guide answers common questions and shows you where to tap." },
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
