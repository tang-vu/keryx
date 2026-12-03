import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { encodeAbiParameters, encodeEventTopics, erc20Abi, stringToHex, type Hex } from "viem";
import { researchReceiptDigest } from "../../lib/research-receipt-integrity";
import { ARC_TESTNET_PROFILE as arc } from "../../lib/arc-network-profile";
import { bundleDigest, blobUrl, prepareReport, receiptUrl } from "./report";
import { checkoutPage } from "./checkout";
import { publishReport } from "./morse";
import { memoAbi, memoContract, paymentCall, verifyPayment, type PaymentReceipt } from "./payment";

const id = "demo-1", payer = "0x1111111111111111111111111111111111111111";
const recipient = "0x2222222222222222222222222222222222222222";
const blob = Buffer.alloc(32, 42).toString("base64url");
const payload = { schema: "urn:keryx:research-receipt:1", dispatch: { id, question: "Why?", answer: "Answer [S1] <script>example</script>" },
  claims: [{ claim: "Example", evidence: [{ marker: "S1", quote: "Public excerpt" }] }],
  citations: [{ marker: "S1", sourceName: "Source" }], settlement: { mode: "offline" } };
const receipt = { payload, integrity: { algorithm: "sha256", canonicalization: "keryx-json-v1", scope: "payload",
  digest: researchReceiptDigest(payload) } };
function service(stored?: Buffer, origin = receipt): typeof fetch {
  return async url => {
    if (String(url) === receiptUrl(id)) return Response.json(origin, { headers: { "X-Keryx-Receipt-Digest": origin.integrity.digest } });
    if (String(url) === blobUrl(blob) && stored) return new Response(new Uint8Array(stored));
    throw Error("unexpected network request");
  };
}
const bytes = () => prepareReport(id, recipient, service());

describe("public Walrus report", () => {
  it("preserves the original evidence and settlement labels, and reads anonymously", async () => {
    const http = vi.fn(service());
    const bundle = JSON.parse((await prepareReport(id, recipient, http)).toString());
    expect(bundle.receipt).toEqual(receipt);
    expect(bundle.payment).toEqual({ network: arc.networkId, recipient, amountMicros: "10000" });
    expect(http).toHaveBeenCalledWith(receiptUrl(id), expect.objectContaining({ redirect: "error", credentials: "omit" }));
  });
  it("rejects non-public, corrupt and substituted receipts", async () => {
    await expect(prepareReport("../mine", recipient, service())).rejects.toThrow("dispatch ID");
    await expect(prepareReport(id, recipient, async () => new Response(null, { status: 404 }))).rejects.toThrow("404");
    const changed = structuredClone(receipt); changed.payload.dispatch.answer = "modified";
    await expect(prepareReport(id, recipient, service(undefined, changed))).rejects.toThrow("digest");
    await expect(prepareReport(id, recipient, async () => Response.json(receipt))).rejects.toThrow("origin digest");
    await expect(prepareReport("another", recipient, async () => Response.json(receipt,
      { headers: { "X-Keryx-Receipt-Digest": receipt.integrity.digest } }))).rejects.toThrow("identity");
  });
  it("passes reviewed bytes through Morse on testnet, retains evidence before readback and refuses duplicate writes", async () => {
    const dir = await mkdtemp(join(tmpdir(), "keryx-walrus-"));
    try {
      const content = await bytes(), digest = bundleDigest(content), publication = "0x" + "a".repeat(64);
      const file = join(dir, "report.json"), cli = join(dir, "dist", "index.js");
      await mkdir(join(dir, "dist")); await writeFile(file, content);
      await writeFile(join(dir, "package.json"), JSON.stringify({ name: "@arcadiasystems/morse-cli", version: "0.14.0" }));
      const write = vi.fn(() => ({ network: "testnet", blobId: blob, digest: "a".repeat(43), entryId: 0 }));
      const publish = (expected: string, http: typeof fetch) => publishReport(file, expected, "demo", publication, { cli, http, write });
      await expect(publish("wrong", service(content))).rejects.toThrow("Reviewed");
      await expect(publish(digest, async () => new Response(null, { status: 404 }))).rejects.toThrow("404");
      expect(write).not.toHaveBeenCalled();
      await expect(publish(digest, service(Buffer.from("wrong blob")))).rejects.toThrow("Walrus bytes differ");
      expect(write).toHaveBeenCalledWith(cli, expect.arrayContaining(["testnet", "--stdin", "reports", publication]), content);
      const saved = JSON.parse(await readFile(join(dir, "keryx-" + digest.slice(2) + ".morse.json"), "utf8"));
      expect(saved).toMatchObject({ blobId: blob, entryId: "0", bundleSha256: digest });
      await expect(publish(digest, service(content))).rejects.toThrow(/EEXIST/);
      expect(write).toHaveBeenCalledTimes(1);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});

async function fixture() {
  const content = await bytes(), call = paymentCall(blob, content);
  const memoTopics = encodeEventTopics({ abi: memoAbi, eventName: "Memo", args: { sender: payer, target: arc.usdcAddress, memoId: call.memoId } });
  const memoData = encodeAbiParameters([{ type: "bytes32" }, { type: "bytes" }, { type: "uint256" }],
    [call.transferHash, stringToHex("keryx:walrus:1:" + blob), BigInt(1)]);
  const topics = encodeEventTopics({ abi: erc20Abi, eventName: "Transfer", args: { from: payer, to: recipient } });
  const data = encodeAbiParameters([{ type: "uint256" }], [BigInt(10000)]);
  const tx: PaymentReceipt = { status: "success", to: memoContract, from: payer, transactionHash: `0x${"4".repeat(64)}`,
    logs: [{ address: memoContract, topics: [memoTopics[0], ...memoTopics.slice(1)] as [Hex, ...Hex[]], data: memoData },
      { address: arc.usdcAddress, topics: [topics[0], ...topics.slice(1)] as [Hex, ...Hex[]], data }] };
  return { content, tx, call };
}

describe("Arc USDC proof", () => {
  it("resolves a transaction to the exact report and compares the public Keryx original", async () => {
    const { content, tx } = await fixture();
    expect(await verifyPayment(tx, service(content))).toMatchObject({ amountUsdc: "0.01", currentKeryxReceipt: "matches",
      dispatch: id, blobId: blob, payer, recipient });
    const historical: typeof fetch = url => String(url) === blobUrl(blob) ? service(content)(url) : Promise.resolve(new Response(null, { status: 404 }));
    expect((await verifyPayment(tx, historical)).currentKeryxReceipt).toBe("unavailable");
  });
  it.each(["revert", "wrong target", "wrong token", "wrong amount", "wrong payer", "other memo", "wrong calldata", "duplicate", "changed bytes"])("refuses %s", async reason => {
    const { content, tx } = await fixture();
    if (reason === "revert") tx.status = "reverted";
    if (reason === "wrong target") tx.to = recipient;
    if (reason === "wrong token") tx.logs[1].address = recipient;
    if (reason === "wrong amount") tx.logs[1].data = encodeAbiParameters([{ type: "uint256" }], [BigInt(10001)]);
    if (reason === "wrong payer") tx.from = recipient;
    if (reason === "other memo") tx.logs[0].topics[3] = ("0x" + "1".repeat(64)) as Hex;
    if (reason === "wrong calldata") tx.logs[0].data = ("0x" + "1".repeat(64) + tx.logs[0].data.slice(66)) as Hex;
    if (reason === "duplicate") tx.logs.push(tx.logs[1]);
    const stored = reason === "changed bytes" ? Buffer.concat([content, Buffer.from(" ")]) : content;
    await expect(verifyPayment(tx, service(stored))).rejects.toThrow();
  });
  it("keeps checkout read-only until the wallet confirms on Arc testnet and retains ambiguous exposure", async () => {
    const { content, call } = await fixture();
    await expect(checkoutPage(blob, "wrong", service(content))).rejects.toThrow("reviewed");
    const html = await checkoutPage(blob, call.memoId, service(content));
    expect(html).toContain("Answer [S1] &lt;script&gt;example&lt;/script&gt;");
    expect(html).toContain("[S1] Public excerpt");
    const button = { disabled: false, onclick: () => {} }, status = { textContent: "" }, store = new Map();
    let chain = "0x1", task: Promise<unknown> = Promise.resolve();
    const request = vi.fn(async ({ method }: { method: string }) => {
      if (method === "eth_chainId") return chain;
      if (method === "eth_requestAccounts") return [payer];
      throw Error("Wallet connection lost after submission");
    });
    runInNewContext(html.split("<script>")[1].split("</script>")[0], { window: { ethereum: { request } },
      document: { getElementById: (value: string) => value === "pay" ? button : status },
      navigator: { locks: { request: (_: string, fn: () => Promise<void>) => task = fn() } },
      localStorage: { getItem: store.get.bind(store), setItem: store.set.bind(store), removeItem: store.delete.bind(store) } });
    expect(request).not.toHaveBeenCalled();
    button.onclick(); await task;
    expect(status.textContent).toContain("Select Arc Testnet"); expect(store.size).toBe(0);
    chain = arc.chainIdHex; button.onclick(); await task;
    expect(request).toHaveBeenCalledWith({ method: "eth_sendTransaction", params: [{ from: payer, chainId: chain,
      to: memoContract, data: call.data, value: "0x0" }] });
    expect([...store.values()]).toEqual(["pending"]);
    button.onclick(); await task;
    expect(request.mock.calls.filter(([call]) => call.method === "eth_sendTransaction")).toHaveLength(1);
  });
});
