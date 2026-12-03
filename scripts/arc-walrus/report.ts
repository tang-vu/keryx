import { createHash } from "node:crypto";
import { getAddress, isAddress, zeroAddress, type Address, type Hex } from "viem";
import { verifyResearchReceipt } from "../../lib/research-receipt-integrity";
import type { ResearchReceipt } from "../../lib/research-receipt-types";
import { ARC_TESTNET_PROFILE } from "../../lib/arc-network-profile";

export const MAX_BYTES = 16 * 1024 * 1024;
const schema = "urn:keryx:walrus-report:1";
export const amountMicros = "10000";
const gateway = "https://aggregator.walrus-testnet.walrus.space/v1/blobs/";

export function bundleDigest(bytes: Uint8Array): Hex {
  return `0x${createHash("sha256").update(bytes).digest("hex")}`;
}

export function receiptUrl(id: string) {
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) throw Error("Invalid dispatch ID");
  return `https://keryx.cc/api/dispatch/${id}/receipt`;
}

export function blobUrl(blob: string) {
  if (!/^[a-zA-Z0-9_-]{43}$/.test(blob) || Buffer.from(blob, "base64url").toString("base64url") !== blob)
    throw Error("Invalid Walrus blob ID");
  return gateway + blob;
}

export async function getBytes(url: string, http = fetch) {
  const response = await http(url, { redirect: "error", credentials: "omit", signal: AbortSignal.timeout(30_000) });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw Error(`Read failed (HTTP ${response.status})`);
  }
  const reader = response.body.getReader(), parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) throw Error("Report exceeds 16 MiB");
      parts.push(value);
    }
  } finally { await reader.cancel(); reader.releaseLock(); }
  return { bytes: Buffer.concat(parts, size), headers: response.headers };
}

export function json(bytes: Uint8Array) {
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}

function checkReceipt(receipt: ResearchReceipt) {
  if (!verifyResearchReceipt(receipt).valid) throw Error("Invalid Keryx receipt or digest");
  const { dispatch, citations, claims } = receipt.payload;
  if (typeof dispatch?.answer !== "string" || !dispatch.answer.trim() ||
      typeof dispatch.question !== "string" || !Array.isArray(citations) || !citations.length || !Array.isArray(claims))
    throw Error("Expected a public research receipt with an answer and cited sources");
  receiptUrl(dispatch.id);
}

function recipient(address: string): Address {
  if (!isAddress(address) || getAddress(address) === zeroAddress) throw Error("Expected a nonzero demo recipient address");
  return getAddress(address);
}

export async function prepareReport(id: string, payee: string, http = fetch) {
  const to = recipient(payee);
  const { bytes, headers } = await getBytes(receiptUrl(id), http);
  const receipt: ResearchReceipt = json(bytes);
  checkReceipt(receipt);
  if (receipt.payload.dispatch.id !== id || headers.get("x-keryx-receipt-digest") !== receipt.integrity.digest)
    throw Error("Public receipt identity or origin digest mismatch");
  const bundle = {
    schema, payment: { network: ARC_TESTNET_PROFILE.networkId, amountMicros, recipient: to },
    receipt,
  };
  const content = Buffer.from(JSON.stringify(bundle, null, 2) + "\n");
  if (content.length > MAX_BYTES) throw Error("Formatted bundle exceeds 16 MiB");
  return content;
}

export function inspectReport(bytes: Uint8Array) {
  const bundle = json(bytes);
  if (bundle?.schema !== schema || bundle.payment?.network !== ARC_TESTNET_PROFILE.networkId ||
      bundle.payment.amountMicros !== amountMicros) throw Error("Unsupported report or testnet payment terms");
  checkReceipt(bundle.receipt);
  return { recipient: recipient(bundle.payment.recipient), id: String(bundle.receipt.payload.dispatch.id),
    receiptDigest: String(bundle.receipt.integrity.digest), memoId: bundleDigest(bytes) };
}
