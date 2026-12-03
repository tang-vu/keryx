import type { ResearchReceipt } from "../../lib/research-receipt-types";
import { blobUrl, bundleDigest, getBytes, json, prepareReport } from "./report";
import { paymentCall, testnetExplorer } from "./payment";
import { ARC_TESTNET_PROFILE as arc } from "../../lib/arc-network-profile";

function escapeHtml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function reportDetails({ dispatch, claims, citations }: ResearchReceipt["payload"]) {
  const sources = citations.map(citation => {
    const title = escapeHtml(citation.itemTitle || citation.sourceName);
    const url = URL.canParse(citation.itemUrl ?? "") ? new URL(citation.itemUrl!) : null;
    const link = url && ["https:", "http:"].includes(url.protocol) && !url.username && !url.password
      ? `<a href="${escapeHtml(url.href)}" rel="noreferrer" target="_blank">${title}</a>` : title;
    return `<li>[${escapeHtml(citation.marker)}] ${link}${citation.evidenceProvenance === "synthetic-demo" ? " (demo source)" : ""}</li>`;
  });
  const evidence = claims.map(claim => {
    const quotes = claim.evidence.map(item => `<blockquote>[${escapeHtml(item.marker)}] ${escapeHtml(item.quote)}</blockquote>`);
    return `<li>${escapeHtml(claim.claim)}${quotes.join("")}</li>`;
  });
  return `<article><h2>${escapeHtml(dispatch.question)}</h2><p style="white-space:pre-wrap">${escapeHtml(dispatch.answer)}</p>
<h3>Cited sources</h3><ul>${sources.join("")}</ul>${evidence.length ? `<details><summary>Claim evidence</summary><ul>${evidence.join("")}</ul></details>` : ""}</article>`;
}

/** Readable report and local EIP-1193 checkout. Only validated identifiers enter the script. */
export async function checkoutPage(blob: string, expected: string, http = fetch) {
  const url = blobUrl(blob), { bytes } = await getBytes(url, http);
  if (bundleDigest(bytes) !== expected) throw Error("Walrus bytes differ from the reviewed bundle");
  const call = paymentCall(blob, bytes);
  if (!(await prepareReport(call.id, call.recipient, http)).equals(bytes))
    throw Error("Public Keryx receipt no longer matches this checkout");
  return `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Keryx · Report payment</title>
<style>body{font:17px/1.55 system-ui;color:#142f2a;background:#fafaf6;max-width:44rem;margin:8vh auto;padding:1.5rem}code{overflow-wrap:anywhere}h1{line-height:1.15}button{font:inherit;background:#145441;color:white;border:0;border-radius:.35rem;padding:.7rem 1.2rem;cursor:pointer}button:disabled{opacity:.65}a{color:#145441}output{display:block;margin-top:1rem;overflow-wrap:anywhere}</style>
<main><h1>Pay for this research report</h1><p><a href="${url}" target="_blank" rel="noreferrer">Read the report and its sources on Walrus</a></p>
${reportDetails(json(bytes).receipt.payload)}
<p>Dispatch <code>${call.id}</code><br>Bundle SHA-256 <code>${expected}</code></p>
<p>Recipient <code>${call.recipient}</code><br>Arc Testnet · 0.01 USDC plus network gas</p>
<button id="pay">Pay 0.01 testnet USDC</button><output id="status" role="status"></output></main>
<script>
const button=document.getElementById("pay"), status=document.getElementById("status");
const key="keryx:arc-testnet:"+${JSON.stringify(expected)};
const tx={chainId:"${arc.chainIdHex}",to:"${call.to}",data:"${call.data}",value:"0x0"};
function show(saved){
  button.disabled=true;
  status.textContent="A payment request was started. Check wallet activity before any further payment.";
  if(/^0x[0-9a-f]{64}$/i.test(saved)){
    status.textContent="Submitted. Check the transaction and verify its memo. ";
    const link=document.createElement("a");link.href="${testnetExplorer}/tx/"+saved;link.textContent=saved;status.append(link);
  }
}
try { const saved=localStorage.getItem(key); if(saved)show(saved); } catch {button.disabled=true;status.textContent="Allow local storage to record this payment attempt.";}
async function pay(){
  button.disabled=true;let started=false;
  try{
    if(!window.ethereum)throw Error("Open this page in a browser with an EVM wallet.");
    const request=(method,params=[])=>window.ethereum.request({method,params});
    const [from]=await request("eth_requestAccounts");
    if(!/^0x[0-9a-f]{40}$/i.test(from)||from.toLowerCase()==="${call.recipient.toLowerCase()}")throw Error("Choose a payer different from the recipient.");
    if(BigInt(await request("eth_chainId"))!==BigInt(tx.chainId))throw Error("Select Arc Testnet in your wallet, then try again.");
    if(localStorage.getItem(key)){show(localStorage.getItem(key));return;}
    localStorage.setItem(key,"pending");started=true;
    const hash=await request("eth_sendTransaction",[{...tx,from}]);
    if(!/^0x[0-9a-f]{64}$/i.test(hash))throw Error("Unknown submission result");
    localStorage.setItem(key,hash);show(hash);
  }catch(error){
    if(started && error.code!==4001){show("pending");return;}
    if(started)localStorage.removeItem(key);
    button.disabled=false;status.textContent=started?"Wallet request declined.":error.message;
  }
}
button.onclick=()=>{
  if(!navigator.locks){button.disabled=true;status.textContent="Open this checkout on localhost in a browser supporting Web Locks.";return;}
  button.disabled=true;
  navigator.locks.request(key,pay).catch(()=>{status.textContent="Could not lock this payment. Check wallet activity.";});
};
</script></html>\n`;
}
