<img src="docs/logo.svg" alt="" width="72">

# Mallow

**Mallow turns a shop’s sales history into working capital on Stellar.**

A café can share its storefront, take payments at the counter and accept online orders through the same till. When the café needs to restock, it can borrow against recent sales. The till repays the advance a little at a time as customers pay.

**[Order from Orbit Café](https://mallowpay.vercel.app/s/orbit-cafe)** · [Open a merchant till](https://mallowpay.vercel.app/merchant) · [Explore the lending vault](https://mallowpay.vercel.app/lend) · [Visit Mallow](https://mallowpay.vercel.app)

Built for [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail). **Stellar testnet only.** The demo uses free test USDC. No real charges or physical pickup.

[![Orbit Café’s live catalogue with a flat white, butter croissant and iced matcha](docs/screenshots/cover.png)](https://mallowpay.vercel.app/s/orbit-cafe)

## Walkthrough for judges

### Buy a coffee and a croissant

1. Open [Orbit Café](https://mallowpay.vercel.app/s/orbit-cafe). Tap **+** on **Flat white** ($3.50) and **Butter croissant** ($2.50).
2. Open **View cart** and check the **$6.00** subtotal. Choose **Checkout** to pay on this device. You can also show a QR code and pay on a phone.
3. Choose **Try the demo** for a browser wallet. If your balance is low, tap **Add $25 in test USDC** and wait for the balance to update. No extension or account setup is required.
4. Choose a **10%** tip, then **Pay $6.60**. When the order says **Paid**, open **View receipt → Payment details → Payment transaction** to verify it on Stellar.

| Cart | Paid order | Receipt |
| --- | --- | --- |
| ![Two products totaling $6.00](docs/screenshots/cart.png) | ![Paid order with a $0.60 tip](docs/screenshots/paid.png) | ![Receipt with the Stellar transaction link](docs/screenshots/receipt.png) |

**Want to try a passkey?** In a fresh browser, choose **Continue with passkey** at checkout. Your device approves the payment and Mallow covers the network fee.

**Short on time?** Compare [receipt #075359](https://mallowpay.vercel.app/receipt/CDXYHQHOXNGENKPCGXL2FLFCPSRBXQXO2AKPGESZ2GMHZW4PXZZGRAGF/1033368970075359) with its [Stellar transaction](https://stellar.expert/explorer/testnet/tx/3d6c21ea58f7515c134ef7921be0a655193c3ea423179455b77d86744a2e6877) and [the café’s till contract](https://stellar.expert/explorer/testnet/contract/CDXYHQHOXNGENKPCGXL2FLFCPSRBXQXO2AKPGESZ2GMHZW4PXZZGRAGF). These screenshots follow that same order. Your purchase will have its own number.

### See the merchant side

Only the café owner can manage Orbit Café. Here’s what the merchant saw after marking the order ready and completing pickup. The two products accounted for $6.00 of the $6.60 in net sales. The rest came from the tip.

![Orbit Café analytics showing one paid order, two items sold and $6.60 in online sales](docs/screenshots/analytics.png)

[View the completed order](docs/screenshots/orders.png) · [View the till balance](docs/screenshots/merchant.png)

To try this yourself, open the [merchant dashboard](https://mallowpay.vercel.app/merchant), choose **Try the demo** and **Open my till**.

A tour opens the first time you use each workspace. Choose **Guide** to see it again or look something up. It covers selling and lending, including how lenders cash out.

- **At the counter**, choose **New sale**, enter an amount and open the payment link or scan the QR code. After paying, find the sale in **Activity** to issue a refund.
- **Online**, open **Store → Manage store**, create a shop, add a product and publish. Buy it in a second browser. Use **Orders** to mark it ready and complete pickup. **Analytics** counts catalogue orders, including those paid by QR. Keypad sales appear in **Activity**.

### Follow the money

Choose **Seller workspace → Lender workspace** above the navigation to keep the same wallet. Under **My money**, choose **Add money**, check **Earned so far**, then choose **Cash out** and **Use full amount** to leave. **Vault** shows everyone’s money together and which shops still owe some of it. **Activity** separates your transactions from everyone else’s.

You can also open the [lending vault](https://mallowpay.vercel.app/lend) and inspect **Shops** and **Activity** without connecting a wallet. Lenders deposit test USDC for shares in the vault. The vault funds advances and collects fees as shops repay. [See the vault screenshot](docs/screenshots/vault.png).

On the [live deployment](deployments/testnet.json), a shop needs sales in at least two of the last four hourly periods to qualify. An eligible shop can draw up to half its recent sales, subject to available cash and a 5,000 USDC cap.

To see repayment without waiting an hour, follow two transactions on our [60-second trial deployment](deployments/testnet-trial-2026-12-15.json).

| Event | What the contracts did |
| --- | --- |
| [Shop drew $20](https://stellar.expert/explorer/testnet/tx/02ce4c1ee932b27b4c18d96a7d92fd6e4d31f88b442d8a5b74b7fc0ed07a51e3) | Added a flat 6% fee, bringing the amount owed to $21.20. |
| [Customer paid $30](https://stellar.expert/explorer/testnet/tx/d0eb1e4cd5d8595434967dadca5f9b235c0d9c5a2003fcb5c2e4a760abe79fe3) | Sent 10% ($3) to the vault in the same transaction. The shop kept $27 and owed $18.20. |

## Architecture

```mermaid
flowchart TD
    Web["React storefront and register"] -->|Catalogue and orders| API["Hono commerce API"]
    API <--> DB["PostgreSQL on Vercel or local SQLite"]
    Web -->|Wallet payment| Till["Merchant till"]
    Web -->|Passkey authorization| Relay["Fee sponsor"]
    Relay -->|Sponsored payment| Till
    Factory["Factory"] -->|Deploys one per merchant| Till
    Till -->|Payment and refund events| Index["Event indexer"]
    Index -->|History| API
    Till -->|Idle funds| Blend["Blend pool"]
    Blend -->|Withdrawals| Till
    Lenders["Lenders"] -->|Deposits| Vault["Capital vault"]
    Vault -->|Advances| Till
    Till -->|Repayments| Vault
```

- **Commerce.** The [web app](apps/web) uses the [commerce API](apps/server/src/commerce) for products, stock reservations and pickup status. The API checks payments against the till and uses the [indexer](apps/server/src/indexer.ts) to reconcile sales and refunds even if the buyer closes checkout.
- **Settlement.** The [factory](contracts/factory) registers each [till](contracts/till) with the [capital vault](contracts/capital). These Rust contracts run on Stellar’s Soroban platform. The vault reads sales from the till contract, independently of the shop database.
- **Wallets.** Customers can sign with a passkey, demo wallet or Stellar wallet. The [relayer](apps/server/src/relay.ts) pays network fees for approved passkey operations.

## What works today

The live demo supports direct and QR checkout, tips, receipts, refunds, pickup tracking and analytics. We also tested [sponsored passkey payments](https://stellar.expert/explorer/testnet/tx/8861429801d151f028e49d6e12a5f7ce0177ea70749d6d45c56be093b41f0eab) and [refunds](https://stellar.expert/explorer/testnet/tx/fe71f0d2fa0749a97576966eacc1dc8be0b18296ba35fad45bb2057d4b6e6202) in desktop and mobile browser layouts using virtual authenticators. Merchants can put idle funds into [Blend](https://stellar.expert/explorer/testnet/tx/60f3059b855e59a41ee960ae19b0be33e31325f6eb871c5cf1eb660bdf2b8c37) and withdraw them through the till.

[Contract addresses and transaction history](docs/technical-guide.md#on-testnet) · [Detailed test coverage](docs/technical-guide.md#what-works-today)

## Run the demo

With Node.js 22.13 or newer installed, run the following from a terminal.

```bash
git clone https://github.com/Prie2st/mallow-app.git
cd mallow-app
npm run demo
```

Open the printed URL. The script installs dependencies, builds the contract clients, prepares a testnet account and starts the API and web app. The local catalogue starts empty. Use the [hosted shop](https://mallowpay.vercel.app/s/orbit-cafe) for the six-product demo or [create a local store](docs/technical-guide.md#try-a-storefront). Stellar’s test network keeps about seven days of activity, so a new copy lists only recent shops and lending. The [hosted vault](https://mallowpay.vercel.app/lend) has the full history.

[Build and test the contracts](docs/technical-guide.md#build-and-test-the-contracts) · [Deployment and setup guide](docs/technical-guide.md#how-to-run)

## Honest notes

- The contracts are unaudited. Use test funds only. Testnet resets can invalidate old receipts and contract links.
- Withdrawals depend on available liquidity. Unpaid advances can cause lender losses. The repayment rule covers only funds that reach the registered till.
- Customers reach a shop through the WhatsApp number, phone or email the seller chooses to publish, and can leave one note with an order. There is no chat inside Mallow and nothing alerts a seller who doesn’t have the app open.
- The storefront supports pickup only. Visitors can finish the demo as soon as they see the receipt. Keep your order tracking link private. It stops working 24 hours after pickup or a full refund.
- Merchants can leave Mallow’s lender directory and hide amounts on their own screen. Neither makes anything private on Stellar: anyone can still look up a till’s payments, sales and advances there.
- We tested the Stellar side of Circle CCTP and simulated the source-chain burn. A full transfer from an EVM wallet remains unverified.

[Operational limits and risks](docs/technical-guide.md#honest-notes) · [Apache 2.0 license](LICENSE)
