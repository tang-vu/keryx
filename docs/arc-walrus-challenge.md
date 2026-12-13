# Pay for a Keryx report on Arc and inspect its evidence on Walrus

The buyer's Arc Testnet transfer carries a Walrus blob ID and the SHA-256 of the exact report bytes. Give a reviewer the transaction hash and they can recover the report, its cited sources and its claim-level evidence. This opt-in demo uses a **0.01 testnet USDC** payment to a recipient the report publisher specifies. Source access and creator rewards keep their original settlement labels inside the Keryx receipt.

## The Six-Blob Decision

[Open the interactive reader](https://aggregator.walrus-mainnet.walrus.space/v1/blobs/by-object-id/0x08c5e2a5b062784118a601f80a64ea8cdf84e67d3685e98202080ae6c60530fb) ·
[Watch the 68-second walkthrough](https://aggregator.walrus-mainnet.walrus.space/v1/blobs/by-object-id/0x62707c18dd1445fc82c5d44c7283995c1b5a8a4a7b0f65c06d6ee9fbaffd9f63) ·
[Download the report JSON](https://aggregator.walrus-mainnet.walrus.space/v1/blobs/by-object-id/0x84f34511d05417eef3fa7a7b89114e1bfc5047e7d88f8d58a58b88105d02001e)

Suppose a rollup operator had nine blobs to post when Ethereum activated Pectra. Was nine the target or the maximum?
Compare the [original Keryx receipt](https://keryx.cc/api/dispatch/eddedd2c-a23a-41f4-8d7a-d890aec2d047/receipt) with the cited roadmap, then open **Check purchase** in the reader.
Select **Verify live on both networks** to check the [0.01 test USDC transfer on Arc Testnet](https://explorer.testnet.arc.io/tx/0x10260ec505ffc3a92e5666f8bd83979348f086a445179c12187fcf00d71bde83) and the report on **Walrus mainnet**.
Select **Test a one-byte edit** to see the hash check fail on a local copy. No wallet or sign-in is required.

The original Morse publication used Walrus testnet. The reader, video and report are now stored on Walrus mainnet for epochs 45 through 84.
The report bytes and blob ID stayed the same, so the original Arc Testnet memo still identifies the report.

| Report reference | Value |
| --- | --- |
| Walrus blob ID | `PGgjvqwKSFKdeMSe7lIdD_2mbvULL5Ed2VALUh2WhSw` |
| SHA-256 | `1a94994f29517e7c0383f2236f35547b11e1adf00080246a3c7f8b74c687d478` |

## Reproduce the testnet workflow

The CLI below publishes through Morse on Walrus testnet. The buyer approves the payment on Arc Testnet. To check the mainnet copy, use the reader above.

### Preview a report

Use Node 24 and install the repository dependencies with `npm ci`. Choose a completed, public Keryx dispatch you have permission to republish. Create an evidence directory and a separate, empty checkout directory. Run these commands from the repository root. Replace the uppercase arguments with your own values.

```sh
node --import tsx scripts/arc-walrus/cli.mts preview DISPATCH_ID RECIPIENT evidence/report.json
```

Read the **whole JSON file** and confirm the recipient. The snapshot contains the original public question, answer, citations, excerpts and settlement metadata. Anyone with the blob can read those bytes for its storage lifetime, even if the Keryx report later becomes private. Keep the printed `bundleSha256` for publication and checkout.

### Publish through Morse

Install `@arcadiasystems/morse-cli@0.14.0` separately. Use an existing funded Sui testnet wallet and a Morse profile with permission to add entries to a blob collection named `reports`. Set `MORSE_CLI_JS` to the installed package's absolute `dist/index.js` path. For a global npm install the package directory is under `npm root -g`. Configure non-interactive access locally with the CLI's encrypted keystore and `MORSE_KEYSTORE_PASSWORD` supplied by your secret manager. [Morse CLI setup](https://docs.morsecms.xyz/quick-start-cli.html)

```sh
node --import tsx scripts/arc-walrus/cli.mts publish evidence/report.json BUNDLE_SHA256 PROFILE PUBLICATION_OBJECT_ID
```

This rechecks the anonymous public receipt, then calls Morse `entry add` with the reviewed bytes. It requests **10 Walrus testnet epochs** and checks the bytes read back from the testnet aggregator. Keep the resulting `.morse.json` file with the blob ID, entry ID and Sui transaction. Testnet storage can expire or reset. [Morse CLI reference](https://docs.morsecms.xyz/cli-commands.html)

If a write times out or readback fails, keep the `.intent.json` and any `.morse.json`. Use the entry name in the intent to find the original write before attempting another. Retrying the CLI in the same evidence directory refuses a duplicate. After recovering the blob ID, checkout performs the readback again.

```sh
morse --profile PROFILE --network testnet --json entry list -P PUBLICATION_OBJECT_ID -C reports --all
```

### Make the testnet payment

```sh
node --import tsx scripts/arc-walrus/cli.mts checkout BLOB_ID BUNDLE_SHA256 checkout/index.html
python -m http.server 8765 --bind 127.0.0.1 --directory checkout
```

Open `http://127.0.0.1:8765` in a browser with an EVM wallet. Check the report and recipient, select **Arc Testnet (5042002)**, then approve the displayed transfer with an externally owned wallet distinct from the recipient. The wallet pays the network gas. The page records the submitted hash, and asks you to check wallet activity if a submission becomes uncertain. The buyer signs one Memo call with an inner ERC-20 USDC transfer. The checkout does not load a Keryx signer. [Arc memo tutorial](https://docs.arc.io/arc/tutorials/send-usdc-with-transaction-memo) · [Arc testnet settings](https://docs.arc.io/arc/references/connect-to-arc)

### Verify from the transaction hash

```sh
node --import tsx scripts/arc-walrus/cli.mts verify ARC_TRANSACTION_HASH
```

The verifier checks the RPC chain ID, successful receipt, Memo contract and event, USDC contract, payer, recipient and exact transfer amount. It resolves the blob ID from the memo, recomputes the bundle hash and checks the embedded Keryx receipt. `currentKeryxReceipt` reports whether today's anonymous Keryx export still matches the snapshot. Historical settlement can change through reconciliation. The transaction proves this demo transfer; the source evidence and its quality are available for inspection in the report.

For a challenge entry, retain the Arc explorer link, Walrus report link, Morse publication and Sui transaction, and the verifier output from an actual payment. The test fixtures exercise the protocol offline.
