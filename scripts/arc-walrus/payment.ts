import { createPublicClient, decodeEventLog, encodeFunctionData, erc20Abi, getAddress, hexToString,
  http, keccak256, parseAbi, stringToHex, type Address, type Hex, type TransactionReceipt } from "viem";
import { ARC_TESTNET_PROFILE as arc } from "../../lib/arc-network-profile";
import { amountMicros, blobUrl, getBytes, inspectReport, prepareReport } from "./report";

export const memoContract = "0x5294E9927c3306DcBaDb03fe70b92e01cCede505";
export const testnetExplorer = "https://explorer.testnet.arc.io";
const testnetRpc = "https://rpc.testnet.arc.io";
export const memoAbi = parseAbi([
  "function memo(address target,bytes data,bytes32 memoId,bytes memoData)",
  "event Memo(address indexed sender,address indexed target,bytes32 callDataHash,bytes32 indexed memoId,bytes memo,uint256 memoIndex)",
]);
const prefix = "keryx:walrus:1:";
const amount = BigInt(amountMicros);

export function paymentCall(blob: string, bytes: Uint8Array) {
  blobUrl(blob);
  const terms = inspectReport(bytes);
  const transfer = encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [terms.recipient, amount] });
  const memo = stringToHex(prefix + blob);
  const data = encodeFunctionData({ abi: memoAbi, functionName: "memo", args: [arc.usdcAddress, transfer, terms.memoId, memo] });
  return { ...terms, chainId: arc.chainId, to: memoContract, amountUsdc: "0.01", value: "0x0", data,
    transferHash: keccak256(transfer) };
}

type Log = Pick<TransactionReceipt["logs"][number], "address" | "data" | "topics">;
export type PaymentReceipt = Pick<TransactionReceipt, "status" | "to" | "from" | "transactionHash"> & { logs: Log[] };
function memoEvent(log: Log) {
  if (log.address.toLowerCase() !== memoContract.toLowerCase()) return;
  try { return decodeEventLog({ abi: memoAbi, eventName: "Memo", topics: log.topics, data: log.data }).args; }
  catch { return; }
}

function matchesTransfer(log: Log, from: Address, to: Address) {
  if (log.address.toLowerCase() !== arc.usdcAddress) return false;
  try {
    const { args } = decodeEventLog({ abi: erc20Abi, eventName: "Transfer", data: log.data, topics: log.topics });
    return args.from === from && args.to === to && args.value === amount;
  } catch { return false; }
}

export async function verifyPayment(tx: PaymentReceipt, httpFetch = fetch) {
  if (tx.status !== "success" || tx.to?.toLowerCase() !== memoContract.toLowerCase()) throw Error("Expected a successful Arc Memo call");
  const from = getAddress(tx.from);
  const memos = tx.logs.flatMap(log => memoEvent(log) ?? []);
  if (memos.length !== 1 || memos[0].sender !== from || memos[0].target.toLowerCase() !== arc.usdcAddress)
    throw Error("Missing or ambiguous Arc USDC memo");
  const memo = memos[0], text = hexToString(memo.memo);
  if (!text.startsWith(prefix)) throw Error("Expected Keryx Walrus memo");
  const blob = text.slice(prefix.length), url = blobUrl(blob);
  const { bytes } = await getBytes(url, httpFetch);
  const report = paymentCall(blob, bytes);
  if (memo.memoId !== report.memoId || memo.callDataHash !== report.transferHash ||
      from === report.recipient || tx.logs.filter(log => matchesTransfer(log, from, report.recipient)).length !== 1)
    throw Error("Report digest, transfer call or USDC movement does not match");
  let currentKeryxReceipt;
  try {
    const current = await prepareReport(report.id, report.recipient, httpFetch);
    currentKeryxReceipt = current.equals(bytes) ? "matches" : "differs";
  } catch { currentKeryxReceipt = "unavailable"; }
  return { network: arc.networkId, txHash: tx.transactionHash, payer: from, recipient: report.recipient,
    amountUsdc: report.amountUsdc, dispatch: report.id, receiptDigest: report.receiptDigest,
    bundleSha256: report.memoId, blobId: blob, reportUrl: url, currentKeryxReceipt, transactionUrl: `${testnetExplorer}/tx/${tx.transactionHash}` };
}

export async function verifyTransaction(hash: string) {
  if (!/^0x[a-f\d]{64}$/i.test(hash)) throw Error("Invalid Arc transaction hash");
  const client = createPublicClient({ transport: http(testnetRpc, { retryCount: 0, timeout: 15_000 }) });
  if (await client.getChainId() !== arc.chainId) throw Error("Unexpected Arc RPC chain");
  const tx = await client.getTransactionReceipt({ hash: hash as Hex });
  if (tx.transactionHash.toLowerCase() !== hash.toLowerCase()) throw Error("Unexpected Arc receipt hash");
  return verifyPayment(tx);
}
