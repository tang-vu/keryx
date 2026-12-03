import { spawnSync } from "node:child_process";
import { open, readFile, writeFile } from "node:fs/promises";
import { resolve, dirname, join } from "node:path";
import { blobUrl, bundleDigest, getBytes, inspectReport, MAX_BYTES, prepareReport } from "./report";

export async function localBytes(path: string) {
  const file = await open(path, "r");
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > MAX_BYTES) throw Error("Expected a regular report under 16 MiB");
    const bytes = await file.readFile();
    if (bytes.length > MAX_BYTES) throw Error("Report exceeds 16 MiB");
    return bytes;
  } finally { await file.close(); }
}

export function morseWriter(entry: string, args: string[], input: Buffer) {
  const result = spawnSync(process.execPath, [entry, ...args], {
    input, encoding: "utf8", timeout: 360_000, maxBuffer: 1024 * 1024, windowsHide: true,
  });
  if (result.error || result.status !== 0) throw Error("Morse did not return a successful receipt. Inspect the entry and wallet before retrying.");
  return JSON.parse(result.stdout);
}

export async function publishReport(file: string, expected: string, profile: string, publication: string, options: {
  cli?: string; http?: typeof fetch; write?: typeof morseWriter;
} = {}) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(profile) || !/^0x[0-9a-fA-F]{64}$/.test(publication))
    throw Error("Expected a Morse profile and full Sui testnet publication object ID");
  const bytes = await localBytes(file);
  if (bundleDigest(bytes) !== expected) throw Error("Reviewed bundle digest differs");
  const terms = inspectReport(bytes);
  const fresh = await prepareReport(terms.id, terms.recipient, options.http);
  if (!fresh.equals(bytes)) throw Error("Public report changed. Review a fresh preview.");
  const cli = options.cli ?? process.env.MORSE_CLI_JS;
  if (!cli) throw Error("Set MORSE_CLI_JS to the installed Morse CLI dist/index.js");
  const entry = resolve(cli);
  const pkg = JSON.parse(await readFile(join(dirname(entry), "..", "package.json"), "utf8"));
  if (pkg.name !== "@arcadiasystems/morse-cli" || pkg.version !== "0.14.0" || entry !== resolve(dirname(entry), "index.js"))
    throw Error("Expected the installed Morse CLI 0.14.0 dist/index.js");
  const name = "keryx-" + expected.slice(2);
  const args = ["--profile", profile, "--network", "testnet", "--rpc", "https://fullnode.testnet.sui.io:443",
    "--json", "entry", "add", name,
    "--publication", publication, "--collection", "reports", "--stdin", "--content-type", "application/json", "--epochs", "10"];
  const intent = join(dirname(resolve(file)), name);
  // One writer for these bytes per evidence directory. Keep ambiguous attempts for read-only recovery.
  await writeFile(intent + ".intent.json", JSON.stringify({ profile, publication, collection: "reports", name, expected }), { flag: "wx" });
  const result = (options.write ?? morseWriter)(entry, args, bytes);
  const url = blobUrl(result.blobId);
  if (result.network !== "testnet" || !/^[1-9A-HJ-NP-Za-km-z]{32,64}$/.test(result.digest) ||
      !/^\d+$/.test(String(result.entryId))) throw Error("Unexpected Morse testnet response. Inspect the named entry.");
  const proof = { network: "testnet", publication, collection: "reports", name, entryId: String(result.entryId),
    suiTransaction: result.digest, blobId: result.blobId as string, bundleSha256: expected, reportUrl: url };
  await writeFile(intent + ".morse.json", JSON.stringify(proof, null, 2) + "\n", { flag: "wx" });
  const stored = await getBytes(url, options.http);
  if (!stored.bytes.equals(bytes)) throw Error("Walrus bytes differ. Retain the Morse receipt and do not repay storage.");
  return proof;
}
