# Pennygrid Privacy Policy

Effective date: 2026-12-14
Applies to: Pennygrid 1.0.0 (four platforms: macOS / Web / iOS / Android)

Pennygrid is a local-first personal finance book. It has no account system, does not upload books to developer servers, and contains no advertising, analytics, or third-party crash-reporting SDK. This policy explains what data the app touches, why it touches it, where the data goes, and how users can export and delete it.

Before release, the developer contact email and a publicly accessible address for this policy must be entered in the app store backend; `<developer contact email>` in the body is replaced by the publisher.

## 1. Data the app processes directly

| Data | Purpose | Storage location |
| --- | --- | --- |
| Accounts, activity, categories, budgets, plans, holdings, prices, and FX rates | Bookkeeping, valuation, reports, data health checks | Loro book in the local app sandbox |
| Local identity, device certificate, recovery-code derivation material, book key | Signing commands, end-to-end encryption, sharing, and recovery | Local app sandbox; optional app lock/local encryption |
| Pending-confirmation accessibility capture/screenshot candidates | For the user to review before recording | Local `Storage`, never enters the book |
| Local API access token, and what agents asked to record | Letting programs the user connects read and record; the user's review before recording | Local `Storage`, encrypted only when local encryption is on; never enters the book |
| Settings such as reminders, widgets, appearance, and import templates | Provide the corresponding features | Local app sandbox |
| Broker API Key | Read-only sync of broker data | Memory; kept in local `Storage` only when the user asks for it, always encrypted; never enters the book |
| Deposits, withdrawals and differences of synced accounts that wait for the user to say what they were | For the user to confirm before recording | Local `Storage`, encrypted only when local encryption is on; never enters the book until confirmed |
| Endpoint, model and key of the user's own AI | Reading payment pages the local rules cannot | Local `Storage`, the key always encrypted, the rest only when local encryption is on; never enters the book |
| Screenshots waiting to be read, when the user sends screenshots as images | Sending them to the user's own AI, and trying again | Local app sandbox, encrypted only when local encryption is on; deleted once read or ignored |

The book stays on this device by default. Data leaves the device only when the user actively exports a backup, shares a file, or turns on sync.

## 2. Network transmission

The app connects to the network only in the following features that the user actively uses. Sync content is always encrypted before it leaves the device: it travels on an encrypted connection between two devices (Noise), directly or through the relay.

1. **Device-to-device sync**: devices the user has paired connect directly within the local network and exchange book updates and attached files over an encrypted connection. While the app runs and a book has other devices, it announces itself on the local network by DNS service discovery (Bonjour on Apple devices) with an identifier derived from the device's public key and its network addresses, so that paired devices find each other. It does not scan the network. The announcement contains no book content and no user or book names; on Apple devices the system adds the device's own local network name. The app remembers the last address of each paired device. A device that is not paired with a book receives nothing from it.
2. **Relay (optional)**: the user may leave it blank, self-host, or use the default relay `https://pennygrid-relay.mslxl.com`. The connection uses TLS, except to a relay the user runs on the same machine or a private network and addresses with `http://`. While it is on and a paired device is not reachable on the local network, the app connects to the relay as long as it is open, and the relay passes on the encrypted connection between the two devices once both are online. The relay stores no content and cannot read it: book content, attachments, names, and device or member identifiers are all inside the encryption. It sees an identifier of the pair of devices derived from their keys, their network addresses, and the time and amount of traffic, and keeps these in memory only while the devices are connected. The logging policy of a self-hosted relay, and of a proxy in front of any relay, is decided by its operator.
3. **Read-only account sync (optional)**: after the user enters their own key or public address and syncs, the app requests the official API of the institution directly from the device: Alpaca (`paper-api.alpaca.markets` or `api.alpaca.markets`), Interactive Brokers (`ndcdyn.interactivebrokers.com` or `gdcdyn.interactivebrokers.com`), Binance (`api.binance.com`), OKX (`www.okx.com`, `eea.okx.com` or `us.okx.com`), Coinbase (`api.coinbase.com`), Kraken (`api.kraken.com`), Bybit (`api.bybit.com`) and Deribit (`www.deribit.com`) with a key, and Hyperliquid (`api.hyperliquid.xyz`), dYdX (`indexer.dydx.trade`) Lighter (`mainnet.zklighter.elliot.ai`) and Polymarket (`data-api.polymarket.com`, its cash from `polygon-bor-rpc.publicnode.com`) with the account's public address. Derive (`api.derive.xyz`) gets the address and signatures made on the device with a session key; Kalshi (`external-api.kalshi.com`) and AX Exchange (`gateway.architect.exchange`) an API key or its signatures; Betfair (`identitysso.betfair.com`, `api.betfair.com`) the user's application key and login. A wallet's public address is sent to public nodes of Ethereum and four chains beside it (`publicnode.com`), which can link it to the device's network address. If the user enters an Etherscan key, the address and that key are also sent to Etherscan (`api.etherscan.io`), which tells the wallet's past transactions. The app only reads: accounts, holdings, and the history of trades, deposits, withdrawals, interest and fees. What it cannot place waits on this device for the user and is not sent anywhere. After a first successful sync it repeats this about once an hour while the app is open, unless the user turns automatic sync off. A key or address is sent only to that institution and does not pass through developer servers.
4. **The user's own AI (optional, off by default)**: after the user turns it on and enters an OpenAI-compatible endpoint, the app automatically sends payment pages the local rules could not read directly to that endpoint: the text of an accessibility-captured page or the OCR text of a screenshot. If the user also turns on sending screenshots as images, the original screenshot is sent instead of its text, with everything visible in it. The address, model, and key are entered by the user, and requests do not pass through developer servers; what the receiving service does with them is decided by its operator. When not set up, the app does not make this request.
5. **Market prices and exchange rates**: to value holdings and draw price and return charts, the app requests public prices by ticker or fund code from Yahoo Finance (`query1.finance.yahoo.com`) and, for mainland China funds, from Eastmoney (`fundgz.1234567.com.cn`, `fund.eastmoney.com`), including the daily closes of the last five years and the candles of an asset the user looks at. What the user types into the online asset search goes to Yahoo Finance too. These services therefore see which instruments are asked for, but never quantities, amounts, or accounts. Exchange rates (`open.er-api.com`) and crypto prices from public exchanges are fetched as complete lists; only a crypto asset's candles and past closes are asked for by ticker, from OKX (`www.okx.com`), Binance (`api.binance.com`) or Yahoo Finance, and Coinbase (`api.exchange.coinbase.com`) is asked for the prices of the coins in the book. Deribit and Hyperliquid are asked for their lists only when the book has an account there. If the user enters a key of their own, CoinAPI (`rest.coinapi.io`) is asked by ticker for coins, and Databento (`hist.databento.com`) for US listings, that the public sources have no price of. FinFeedAPI (`api.prediction-markets.finfeedapi.com`) is asked for outcomes of prediction markets likewise, GridNews (`api.gridnews.io`) for news of a stock and Aperiodic (`stream.aperiodic.io`) for figures of a coin whose page the user opens, each only with the user's key. Prices and searches of event contracts go to Polymarket (`gamma-api.polymarket.com`, `data-api.polymarket.com`) and Kalshi; monthly prices of delisted coins come from Tardis (`api.tardis.dev`).
6. **Local API for agents (optional, off by default)**: on computers, the user can let programs on the same computer read the open book and record entries. The app then listens on the loopback address `127.0.0.1` only, which other devices cannot reach, and answers only requests that carry the access token shown in its settings. The app itself sends nothing anywhere for this, but a connected program can read the whole book, and an agent may send what it reads to its own model provider under that provider's policy. By default nothing a program asks to record enters the book until the user approves it.

Beyond this, the app does not send books, amounts, descriptions, identity, or device information to the developer or any third party.

## 3. System permissions and their purposes

- **Network** (Android `INTERNET`, `ACCESS_NETWORK_STATE`; iOS network capability): device-to-device sync, optional relay, read-only broker sync, and the endpoint of the user's own AI.
- **Local network** (iOS `NSLocalNetworkUsageDescription`): used to pair with another device on the same local network by invitation code, and afterwards to reconnect to paired devices automatically. Without a paired device the app does not use the local network. It exchanges data only with paired devices.
- **Notifications** (Android `POST_NOTIFICATIONS`; iOS notifications): budget, bill, and plan reminders. Requested only when the user turns on reminders; if declined, the app remains usable, it just does not show notifications.
- **Accessibility service** (Android, optional): reads only the payment-success page text of payment apps the user has allowlisted, to generate pending-confirmation records; it does not tap, type, take screenshots, connect to the network, or write to disk. The app sends the text of such a page only to the user's own AI, if set up. See [play-accessibility-compliance.md](play-accessibility-compliance.md) for the detailed boundaries.
- **Screenshots and App Intents** (iOS, optional): Shortcuts hands images the user actively captures to the app extension, which runs Vision OCR locally or, when the user turned on sending screenshots as images, hands the image to the app. The app sends them only to the user's own AI, if set up.
- **Files, photos, clipboard, and sharing** (all platforms): when the user picks screenshots to be read, actively imports/exports statements or backups, or copies ciphertext.
- **Local encryption** (optional): encrypts the book and the app's settings on this device.
- **System key store** (Keychain on iOS and macOS, Keystore on Android): holds one random key, made by the app, that encrypts the AI key and remembered broker keys. On other platforms these are kept only with local encryption on, and otherwise until the app closes.

The app does not request permissions for contacts, SMS, call logs, precise location, camera, microphone, or health data.

## 4. Logs and crash information

- The app's own sync and relay code does not log request content, amounts, descriptions, or keys; the relay process logs no connections.
- The book, pending-confirmation queue, and keys are not written to app logs.
- The app does not integrate a third-party crash-reporting SDK. The operating system or app store may collect crash stacks, device model, and system version; this information is handled by the platform under its own policy, and the app does not actively attach book content.
- If the user captures system logs or debug build output themselves, they should review and redact it themselves.

## 5. Retention and deletion

- The local book and pending-confirmation queue are retained until the user deletes them or uninstalls the app.
- The relay retains nothing. After deleting a book or leaving a shared book, the app removes the corresponding state from the local device, but does not promise to recall copies on other devices, in backups, or in exports.
- Four levels of deletion: delete the copy on this device, leave the shared book, Owner deletes the book, destroy the local profile. The effect of each level is explained in the app before it is executed; destroying the profile clears `wealth.*`, `risk-lab:*`, the app lock, and local encryption keys, and generates a new identity.
- Encrypted backups (`.pennygrid`) and files exported by the user are kept by the user; deleting the app does not delete these external copies.

## 6. Sharing and sale

The developer does not sell personal data and does not use book content for advertising or profiling. Data is transmitted only in the sync, relay, broker, or own-AI features that the user actively turns on, and only within the scope described above, to the party the user chooses.

## 7. Children

Pennygrid is not directed to children under 13 and does not knowingly collect children's data.

## 8. User rights

Users can view, edit, export, or delete data in the app at any time; when changing devices, they can restore using the recovery code and encrypted backup. For questions about this policy or data processing, contact `<developer contact email>`.

## 9. Changes

When features or data flows change, this policy's effective date will be updated; when new categories of data or new recipients are involved, the app or the store listing will be updated with an explanation before release.
