# LuckyShield

LuckyShield is a giveaway with scratch cards. The prizes are locked on BNB Chain before anyone joins, the winners are
drawn in front of everybody, and each winner is paid in private ZEC.

Guests need only a phone browser: no wallet, no account and no fee.

- Website: https://luckyshield.pages.dev
- Contract on BNB testnet:
  [`0xCF61Fd8228047c7ab4892949C01db44D5aF61ea1`](https://testnet.bscscan.com/address/0xCF61Fd8228047c7ab4892949C01db44D5aF61ea1)
- Test USDT, free for everyone:
  [`0x684ac793CB5649F77cFc282a52009f1E7475E3cB`](https://testnet.bscscan.com/address/0x684ac793CB5649F77cFc282a52009f1E7475E3cB)

It is our entry for the track "Shielded Labs × NoirWallet: Bringing ZEC to BNB Chain" of the
[BNB Privacy Hackathon](https://www.hackquest.io/hackathons/BNB-Privacy-Hackathon).

> **Test version.** It has not been audited and only runs on test networks. Do not use it with real money.

## Contents

- [Why](#why)
- [How it works](#how-it-works)
- [See it work](#see-it-work)
- [Who it is for](#who-it-is-for)
- [Fair play](#fair-play)
- [Privacy](#privacy)
- [How we use NoirWallet](#how-we-use-noirwallet)
- [Getting started](#getting-started)
- [Going online](#going-online)
- [Repository structure](#repository-structure)
- [Known limitations](#known-limitations)
- [License](#license)

## Why

Crypto communities give away prizes, but nobody can check that the money exists or that the draw was fair. Fake claim
pages empty people's wallets. And a prize in USDT shows the host the winner's address, balance and later payments.

## How it works

```mermaid
flowchart LR
    A[Host locks the prizes] --> B[Guests join with a card]
    B --> C[Chainlink gives a random number]
    C --> D[Winner enters a private ZEC address]
    D --> E[Payer sends private ZEC]
    E --> F[Contract gives the payer the USDT]
```

1. The host chooses the cards, prizes and dates, and locks the USDT. Nothing can be changed afterwards.
2. The page makes the cards, each with a QR code and a written code. They are made in the host's browser and never sent
   to us.
3. A guest scans a card, which ties it to that phone. From then on, the code alone is worth nothing, so even the host
   cannot use it.
4. The host opens the draw. A random number from Chainlink decides which of the joined cards win.
5. A winner has 30 days to enter a private ZEC address. The phone encrypts it, so only the payer can read it.
6. The payer sends the ZEC with [NoirWallet](https://github.com/NoirWallet/noir-wallet). Our service checks the payment
   on the Zcash network, and the contract gives the payer the USDT of that prize.
7. If nobody pays within 7 days, the winner can take the USDT instead. Prizes that nobody won or claimed go back to the
   host.

In this version, our team is the payer, at a fixed rate of 400 test USDT for 1 test ZEC.

## See it work

Our first giveaway on the test networks is finished: https://luckyshield.pages.dev/giveaway/1. Five cards joined, three
won, and all three were paid in ZEC on 27 December 2026 (UTC).

| Card | Prize        | ZEC payment on Zcash testnet                                                                                          |
| ---- | ------------ | --------------------------------------------------------------------------------------------------------------------- |
| 003  | 5 test USDT  | [`075d0b2c…e381`](https://testnet.cipherscan.app/tx/075d0b2c4205b8975c8bb0b75abc82e004e533c3a55d331548850d559a88e381) |
| 004  | 5 test USDT  | [`4030c3bc…bf49`](https://testnet.cipherscan.app/tx/4030c3bcbb9126c59dc4efda54c63860826f395367fcb105f9108bf3eda0bf49) |
| 005  | 20 test USDT | [`0e890b44…67de`](https://testnet.cipherscan.app/tx/0e890b448b522fde5c1d85585553d758286be2bae98e0420673250b1dbc867de) |

You can check three things without trusting us:

- **The draw:** press "Repeat the draw" on the giveaway page. Your browser works out the winners again from the random
  number of Chainlink.
- **The payments:** the contract keeps the number of the ZEC payment for each card. Call `claimOf(1, 3)` to read the
  first one.
- **The privacy:** open a payment above. Zcash shows that it happened, but not who paid, who received it or how much.

To try it yourself, open the [website](https://luckyshield.pages.dev). To run everything on your own computer, see
[Getting started](#getting-started).

## Who it is for

Crypto communities that give away prizes, at meetups or in online groups, and Zcash communities that want to give people
their first private ZEC.

- **For ZEC:** every winner needs a private ZEC address, so each giveaway brings new people to private payments.
- **For BNB Chain:** every giveaway locks its prize money in a contract on BNB Chain, and guests use that contract
  without a wallet or BNB.

## Fair play

| Possible cheating                        | What stops it                                                                |
| ---------------------------------------- | ---------------------------------------------------------------------------- |
| The host announces money they don't have | Nobody can join before all prizes are locked                                 |
| The host chooses the winners             | The random number comes from Chainlink VRF, with a proof the contract checks |
| The host uses a winning code             | The card already belongs to the guest's phone                                |
| The host never opens the draw            | After the deadline, anyone can open it                                       |
| The payer does not pay                   | After 7 days, the winner can take the USDT                                   |

The public page of a giveaway lets anyone repeat the draw in their own browser and compare the winners.

## Privacy

| Data                                    | Public | Host | Payer |
| --------------------------------------- | :----: | :--: | :---: |
| Prizes, joined cards and winning cards  |  Yes   | Yes  |  Yes  |
| How much ZEC a winning card gets        |  Yes   | Yes  |  Yes  |
| The winner's ZEC address                |   No   |  No  |  Yes  |
| The winner's balance and other payments |   No   |  No  |  No   |

Our service learns the address when it checks the payment. It is never on BNB Chain.

## How we use NoirWallet

The payer uses NoirWallet for both chains: as the BNB Chain wallet, and to send the ZEC through its Zcash adapter,
[`@noir-wallet/sdk`](https://www.npmjs.com/package/@noir-wallet/sdk). The code is in
[`web/src/payer.ts`](web/src/payer.ts).

1. `getZcashProvider()` finds the wallet, and `connect()` asks for the payer's account. We only accept a testnet account
   whose payments our service can see.
2. `getBalance()` tells us if there is enough ZEC ready for the next prize.
3. `sendTransaction()` asks the payer to approve one payment. We set `fundingSource: 'shielded'`, so the ZEC comes from
   the private balance, and add a memo with the number of the giveaway and the card.
4. The page gives the transaction number to our service. It gets the transaction from a public Zcash server and opens it
   with the payer's viewing key ([`reader/zcash.mjs`](reader/zcash.mjs)). This key can see payments, but not spend.
5. If the address, amount and memo are right and the payment has 2 confirmations, the service calls `confirmPaid` on BNB
   Chain. The contract gives the payer the USDT and never accepts the same ZEC payment again.

## Getting started

You need [Node.js](https://nodejs.org) 22.23.4 or later.

```bash
npm install
npm run compile
npm test
```

The tests use a local blockchain and a pretend Zcash network, so you don't need a wallet or test coins.

To try the website on your own computer, run these two commands in two windows:

```bash
npm run local
npm run web
```

Then open http://localhost:5190. More commands:

```bash
npm run test:contracts   # only the contract tests (also test:reader, test:web, test:service)
npm run types            # check the types
npm run format:check     # check the layout of the code
npm run check-chainlink  # play a giveaway with Chainlink's real testnet contract, only simulated
```

## Going online

You need a free Cloudflare account, NoirWallet in Testnet Mode, and a little test BNB. No private key is typed anywhere:
the service's key is made by a small program and handed straight to Cloudflare, and the contracts are created with a
normal wallet.

```bash
npx wrangler login
npx wrangler deploy --config service/wrangler.jsonc
npm run make-service-key    # shows only the address of the new key
npm run enter-viewing-key   # paste the payer's Zcash TEST viewing key in the hidden field
npm run setup               # choose the payer and create the contracts with your wallet
npm run create-website
npm run publish:web
```

A viewing key shows every payment of its wallet, so use a separate test wallet.

## Repository structure

```text
contracts/   LuckyShield, our free test USDT, and a pretend random number for tests
test/        Contract tests
reader/      Reads private Zcash payments with a viewing key
service/     Sends joins and claims, and confirms ZEC payments
web/         The website and its tests
hosting/     Connects the website to the service at Cloudflare
scripts/     The local network and the setup
PRD.md       Product plan and rules
```

## Known limitations

- The host could join with cards they kept. The public page shows how many cards joined, so people can compare that with
  the room, but we cannot stop it.
- The winner has to trust our service: it tells the contract that the ZEC arrived. It can only send the USDT to one
  fixed payer, for a claimed prize, and once for each ZEC payment. A real product would need a proof that no single
  company controls.
- We do not know whether each card went to a different person.
- NoirWallet is a browser extension for computers. A guest can join and claim on a phone, but needs a wallet to receive
  the ZEC.
- The payer approves each payment in NoirWallet, which sends to one person at a time. "Pay all" goes through the whole
  list, but a hundred winners still take time. Paying many winners in one Zcash transaction is the next step.
- If the winner takes the USDT instead, that payment is public.
- A guest who loses the phone, or clears its browser, needs the backup link. Without it, nobody can claim the prize, and
  it goes back to the host after 30 days. Whoever has the link can take the prize.

## License

Released under the [MIT](LICENSE) license. The examples in `reader/examples/` come from the
[official Zcash test vectors](https://github.com/zcash/zcash-test-vectors) and the Zcash developers' `orchard` package,
except `our-payment.bin`, which is our own test payment.
