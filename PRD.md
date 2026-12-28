# LuckyShield PRD

Dec 27, 2026.

A community gives out scratch cards, at an event or online. The prizes are locked on BNB Chain before it starts, the
winners are drawn live, and each winner is paid in private ZEC. Nobody has to connect a wallet to claim.

We plan to enter it in the [BNB Privacy Hackathon](https://www.hackquest.io/hackathons/BNB-Privacy-Hackathon), in the
track "Shielded Labs × NoirWallet: Bringing ZEC to BNB Chain".

The project owner chose the name, and agreed to the joining step and the start of building on 27 December.

## Problem

Crypto communities give away prizes to attract people. Four things go wrong:

1. **Nobody can check the prize.** Anyone can announce 500 USDT and never pay it.
2. **Nobody can check the draw.** The host can pick a friend.
3. **Claiming is dangerous.** Fake claim pages ask people to connect their wallet, and then empty it.
4. **The prize exposes the winner.** With USDT, the host learns the winner's address, and can see their balance and
   follow what they do later.

Communities already spend time on this. LiveZEC and ZcashBrazil ran
[three public draws](https://github.com/zcashbr/road_to_vice_city) from September to November 2026. They published their
lists and used a future Zcash block to choose the winner. That was fair, but done by hand. Zcash Nigeria reported a
[Ramadan giveaway](https://forum.zcashcommunity.com/t/zcash-nigeria-2026/53654) in March 2026.

## Users

| User                                                        | What they need                                       |
| ----------------------------------------------------------- | ---------------------------------------------------- |
| Host (first Zcash communities, later other crypto projects) | A giveaway people trust, with little work            |
| Guest (gets a card, may be new to crypto)                   | A fair chance, and a safe and private way to be paid |
| ZEC payer (sends the ZEC)                                   | Certainty of getting USDT back for the ZEC they send |
| Public visitor                                              | Check that the prizes exist and the draw was fair    |

In the first version, our team is the ZEC payer.

## Goals

- One complete giveaway on the test networks: prizes locked, 5 or more cards joined, a live draw, and a winner paid in
  private test ZEC.
- Anyone can check the locked prizes and repeat the draw from public numbers.
- A guest joins with only a phone browser: no wallet, no account and no fee.
- A first-time tester joins with a card without our help.

## Not in this version

- Real money. We use only free test tokens.
- Selling cards. Cards are always free.
- A live ZEC price. The test version uses one fixed rate that is shown on the page.
- Many ZEC payers who compete with each other.
- Many winners in one Zcash payment. Zcash can do this, but NoirWallet sends to one person at a time, and our contract
  takes one payment for each prize.
- A payer program that pays every claim by itself. It would have to hold the key of a wallet with money.
- Accounts, chat, bots and a mobile app.
- Proof that every card was given to a different person. We cannot know that.

## How it works

1. **Prepare.** The host chooses the number of cards, the prizes and the dates, and locks the USDT on BNB Chain.
2. **Print.** The page makes the cards. Each has a QR code and a written code, hidden under the scratch layer. For an
   online giveaway, the host sends each code in a private message.
3. **Join.** From the announced time, a guest scratches the card and scans it. The card now belongs to that phone. No
   wallet is needed.
4. **Draw.** The host presses **Open**. Joining stops, and a random number from outside decides which joined cards win.
   Every phone shows its result.
5. **Claim.** A winner has 30 days to enter a private ZEC address. The page explains how to get a wallet.
6. **Pay.** The ZEC payer sends private ZEC to that address. When the payment is confirmed, the contract gives the payer
   the USDT for that prize.
7. **Finish.** Prizes that nobody won or claimed go back to the host.

### Example

A community locks 500 test USDT: one prize of 100, ten of 20 and forty of 5. It prints 100 cards.

At the meetup, 80 people join. The screen shows "80 cards joined, 500 USDT locked". The host presses Open, and 51 phones
show a prize. Ada wins 20. She has no ZEC wallet, so she installs one at home and enters her address two days later. She
receives private ZEC worth 20 USDT at the fixed test rate. The public page shows that one more prize was paid. It never
shows her address.

### Why people join before the draw

The host makes the cards, so the host knows every code. Without joining, the host could look up the winning card after
the draw and use its code first. Joining ties the card to the guest's phone **before** anyone knows which cards win.
After that, the code alone is worth nothing.

## Fair play rules

| Possible cheating                                      | What we do                                                                                                 | What remains                                                                    |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| The host announces prizes without money                | Joining cannot start before all prizes are locked                                                          | Nothing                                                                         |
| The host chooses the winners                           | The random number comes from Chainlink VRF, which gives a proof that the contract checks                   | Nothing known                                                                   |
| The host steals a winning code after the draw          | The card is already tied to the guest's phone                                                              | Nothing                                                                         |
| The host uses a guest's code before the guest does     | Joining starts at an announced time with a public count at zero, and the guest sees "already used" at once | The guest must complain on the spot                                             |
| The host joins with cards they kept                    | The public page shows how many cards joined, so people can compare it with the room                        | **We cannot stop this**                                                         |
| The host never opens the draw                          | After a deadline, anyone can start the draw                                                                | Nothing                                                                         |
| The random number never comes                          | After a day, anyone can ask again. The first number counts, so nobody can throw a result away              | If there is no draw 30 days after joining ended, the prizes go back to the host |
| One guest collects many cards                          | The host gives one card to each person                                                                     | Online this is much harder to prevent                                           |
| The ZEC payer does not pay                             | After 7 days, the winner can take the USDT instead, at a BNB Chain address of their choice                 | That way of being paid is public                                                |
| Our service says that a prize was paid, but it was not | It can only send USDT to one fixed payer, for a claimed prize, once for each ZEC payment                   | The winner has to trust our service                                             |

We state the remaining limits openly on the website.

## Privacy

| Who                                          | Can see                                                                                                                                                        | Cannot see                                                           |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Public                                       | Prizes, number of cards, which card numbers joined and won, how much ZEC each winner agreed to, which prizes were paid, and the number of each ZEC transaction | Names, ZEC addresses, balances, and what is inside a ZEC transaction |
| Host                                         | The same, and which code belongs to which card number                                                                                                          | The winner's ZEC address, and where the money goes                   |
| ZEC payer, and our service after the payment | The address and amount of each payment                                                                                                                         | The winner's balance and other payments                              |

- The ZEC address is encrypted in the guest's browser so that only the ZEC payer can read it. It is never public on BNB
  Chain.
- A host who writes down which person got which card can know that this person won. They still cannot follow the money.
- People in the room may see who celebrates. No software can hide that.

## Screens

| Screen            | Must do                                                                                                      |
| ----------------- | ------------------------------------------------------------------------------------------------------------ |
| Create a giveaway | Choose cards, prizes and dates. Lock the USDT. Show clearly what is still missing                            |
| Print cards       | One page of cards with QR and written codes. Warn that the codes are secret                                  |
| Public page       | Money locked, cards joined, countdown, Open button for the host, results, and "check the draw yourself"      |
| My card           | Join, wait, see the result, enter the ZEC address, follow the payment                                        |
| Payer             | Connect NoirWallet, see which prizes wait, pay one or "Pay all": one after the other, each with one approval |

### Rules the app must enforce

- It accepts only private ZEC addresses, and it refuses real-network addresses in the test version.
- The guest confirms the exact amount of ZEC before it is fixed.
- It never asks a guest for a secret recovery phrase, and says so on the page.
- It offers every guest a private backup link as soon as they joined, for when the phone is lost or its browser data is
  cleared. It says clearly that the prize can be lost without this link. The guest can send the link to themself. We add
  no security question: our service would have to keep the answers, and could then take prizes.
- It says that the ZEC price goes up and down.
- It says "test money" on every screen.

## Technical design

| Part          | Choice                                                                                                                  |
| ------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Contract      | Solidity, on BNB Smart Chain testnet (chain 97)                                                                         |
| Prize money   | Our own free test USDT                                                                                                  |
| Random number | Chainlink VRF v2.5. Its coordinator on BNB testnet is `0xDA3b641D438362C440Ac5458c57e00a712b66700`. It accepts test BNB |
| ZEC           | Zcash testnet, NoirWallet 2.3.1 or newer in Testnet Mode, through its public SDK                                        |
| Website       | React                                                                                                                   |
| Small service | Sends the guests' joins to BNB Chain and pays the fee, and confirms ZEC payments with a viewing key                     |

### Main contract actions

- **create:** stores the prizes, dates and card list, and takes the USDT. Nothing can be changed afterwards, so the host
  cannot add cards later. At most 500 cards, 10 groups of equal prizes, and 90 days until joining ends.
- **join:** the card's secret code signs the key made by the guest's phone. A copied message cannot be used for another
  phone.
- Joining ends at a fixed date, or earlier when the host opens the draw.
- **open:** ends joining and asks for the random number. The host can press it as soon as somebody joined, or anyone
  after the deadline. Whoever presses it pays Chainlink's fee, about 0.00004 test BNB.
- **claim:** the phone's key signs the amount of ZEC and a fingerprint of the encrypted address. Winners have 30 days
  from the moment of the draw.
- **confirmPaid:** the service confirms the ZEC payment, and the payer gets the USDT. The payer is fixed when the
  contract is made. Each prize can be paid once, and each ZEC payment counts for one prize.
- **takeUsdt:** if nobody paid in 7 days, the winner takes the USDT. The payer must not send ZEC near the end of those 7
  days, because the winner could then take the USDT as well.
- **finish:** returns to the host what nobody won or claimed, after the claim period. When nobody joined, everything
  goes back as soon as joining ended. Anyone can press it, but the money only goes to the host.

The contract refuses to be made on a main network.

The contract mixes the joined cards with the random number, then gives out the prizes from largest to smallest. If fewer
people join than there are prizes, the smallest prizes go back to the host.

### The secret codes

The card list on BNB Chain holds the address that belongs to each code. Someone could try to guess codes on their own
computer and compare them with that list. So a code needs at least 16 random letters and numbers, shown in groups of 4.
A short code would not be safe.

The website makes the codes in the host's browser and saves them there **before** the prizes are locked. They never go
to our service or to BNB Chain. If the host loses them, nobody can join, and the prizes come back after joining ended.
So the page offers a backup file. The QR code holds a link with the code behind a `#`, a part that browsers never send
to a website.

Letters are 0-9 and A-Z without I, L, O and U, because people mix those up.

### How a guest joins

1. The phone makes a new key for this one card, and saves it **before** anything is sent. Without that key, nobody could
   claim the prize.
2. The card's secret code signs the address of that key. Only this signature goes to our service, never the code or the
   key.
3. Our service sends it to BNB Chain and pays the fee. It tries it first without sending, so a wrong request costs
   nothing.
4. The phone looks at BNB Chain itself, and only then says "You're in". It does not believe our service.

A typed code can belong to more than one giveaway, because anyone can copy the public addresses of the cards into a new
one. The oldest giveaway is the real one: before it was made, nobody else could know those addresses.

The service uses one fixed gas limit for every join. Every eighth join costs more, and with a whole room joining at the
same moment, an estimate was too low and most joins failed in our test.

The service sends all its transactions one after the other from its own address, so two joins never get the same
transaction number.

### How a winner claims

1. The winner types a private ZEC address. The page refuses addresses of the main network and addresses with a mistake.
2. The phone locks the address in a box that only the payer can open. The payer's public key is part of the contract, so
   our service cannot swap it for another one.
3. The phone signs the amount of ZEC and a fingerprint of the locked box. Only the fingerprint goes to BNB Chain. Our
   service keeps the box.
4. The payer opens the box on the page `/payer`. The key for it comes from a signature of the payer's wallet, and is
   never saved. NoirWallet sends the ZEC with the number of the giveaway and the card in the message.
5. The payer's page tells our service the address and the transaction. The service compares the address with the
   fingerprint, waits for 2 Zcash blocks, checks the payment with the viewing key, and then the contract pays the USDT.

The test version uses one fixed rate: 400 test USDT is 1 test ZEC.

### Going online

The website runs at Cloudflare Pages and passes requests on to our service, a Cloudflare Worker without a public address
of its own. The service has two secrets there, its own key and the payer's viewing key. Nobody has to see or type the
service's key: a small program makes it and hands it to Cloudflare. The project owner makes the contracts with a normal
wallet on a setup page that only exists on their own computer.

### How we know that ZEC was sent

Private payments cannot be seen on the Zcash network, so BNB Chain cannot check them by itself. NoirWallet can share a
**viewing key**: it shows payments, but cannot spend. The payer gives this key to our service, which looks for a payment
with the right address, amount and prize number.

**This was the biggest risk, so we built it first.** Another team reads incoming payments this way. We must read
**outgoing** ones.

On 27 December we wrote a small reader and tested it with the official Zcash examples. It opens payments that a wallet
sent, received or got back as change. It also checks that each note is the one recorded on the network, so a dishonest
payer cannot write a false payment for their own key. The same day it opened our own test payment from NoirWallet with
the payer's viewing key: 0.001 test ZEC sent, 0.123976 back as change. So part 1 of the building order works, and Plan B
is only a reserve.

**Plan B:** the winner presses "It arrived", which releases the USDT to the payer.

In both plans, the first version trusts our own service or people. A real product would need a proof that no single
company controls. We say this openly.

### Rules for the developer

- Never put a private key or a recovery phrase in the code, a config file, a test, a log or a Git commit.
- The service needs its own test key. The project owner enters it directly with the hosting company, outside the code.
- The viewing key belongs to a separate test wallet, because it shows every payment of that wallet.
- Test every contract rule, including every row of the fair play table.
- Work in small parts, one pull request for each part.

## Hackathon fit

Entries close on 15 January 2027 at 23:59 UTC, which is 12:59 am on 16 January in Nigeria. Our own target is 13 January.

| What this track judges | How we answer it                                                                      |
| ---------------------- | ------------------------------------------------------------------------------------- |
| Functionality          | A complete giveaway on both test networks, with public transactions                   |
| ZEC adoption           | Every winner needs a private ZEC address to be paid. For some it can be their first   |
| BNB Chain value        | BNB Chain locks the prizes and runs the draw. Zcash has no smart contracts like these |
| User experience        | A guest needs a phone browser and one code                                            |
| Adoption potential     | Zcash communities already run giveaways, and do parts of the work by hand             |

On 27 December, the gallery had 502 projects, 29 of them in this track by our last count. We found several private gifts
and money links, but no giveaway cards with a public draw that pay in ZEC. New entries are still being added.

### What we must submit

- [ ] Public code with setup instructions
- [ ] A demo that others can open, or clear steps to run it
- [ ] Proof of the ZEC payment, such as transaction numbers
- [ ] A short text: the problem, the use, and the value for BNB Chain
- [ ] Live website
- [ ] Post on X
- [ ] Video

## Building order

| Part                                                                     | Finished when                                                                 |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| 1. Private payment test (done)                                           | We send test ZEC with NoirWallet, and a program finds it with the viewing key |
| 2. Contract: lock and join (done)                                        | Tests pass for locking, joining, copied codes and dates                       |
| 3. Contract: draw, claim and pay (done)                                  | Tests pass for every row of the fair play table                               |
| 4. Website: create and print (done, on the local test blockchain)        | A host can lock test money and print cards                                    |
| 5. Website: my card and public page (done, on the local test blockchain) | Five phones or browsers can join and see a live draw                          |
| 6. Payer page and service (done)                                         | A winner receives test ZEC and the payer receives test USDT                   |
| 7. Test, video and submission                                            | People outside the team finish it without help                                |

**If time is short,** we remove things in this order: the design of the printed cards, online giveaways, and automatic
confirmation (we use Plan B). We never remove the locked prizes, joining, the draw, or the private ZEC payment.

**Stop rule:** if part 1 fails and Plan B also does not work by 31 December, we stop and choose again.

## Risks

| Risk                                              | What we do                                                                                                                                                                                     |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The service cannot read outgoing private payments | Tried first, and it works. Plan B is the reserve                                                                                                                                               |
| Winners who only have a phone                     | Joining works on a phone. NoirWallet is a computer browser extension, so in the test version the winner needs a computer for the wallet. We have not checked phone wallets on the test network |
| Test ZEC runs out                                 | The free page gives 0.125 a day. We use small prizes and collect every day                                                                                                                     |
| Zcash's test network is changing                  | Its last big change was on 11 December. We use current versions, and record a working run early                                                                                                |
| Free prize draws have legal rules                 | Test money only. Real use needs legal advice in each country                                                                                                                                   |
| Another team builds the same                      | Our strength is the joining step and the public draw, and we show them first                                                                                                                   |

## Open questions

- Which community or event would we show in the video?
- Who reviews the code of this project?
