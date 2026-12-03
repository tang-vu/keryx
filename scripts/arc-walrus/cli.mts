import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { checkoutPage } from "./checkout";
import { publishReport } from "./morse";
import { verifyTransaction } from "./payment";
import { bundleDigest, prepareReport } from "./report";

const usage = `node --import tsx scripts/arc-walrus/cli.mts <command>
  preview DISPATCH_ID RECIPIENT REPORT.json
  publish REPORT.json REVIEWED_SHA256 MORSE_PROFILE PUBLICATION_ID
  checkout BLOB_ID REVIEWED_SHA256 CHECKOUT.html
  verify ARC_TRANSACTION_HASH`;

export async function main([command, ...args]: string[]) {
  if (command === "--help" && !args.length) return usage;
  if (command === "preview" && args.length === 3) {
    const bytes = await prepareReport(args[0], args[1]);
    await writeFile(args[2], bytes, { flag: "wx" });
    return { report: args[2], bundleSha256: bundleDigest(bytes), amountUsdc: "0.01" };
  }
  if (command === "publish" && args.length === 4) return publishReport(args[0], args[1], args[2], args[3]);
  if (command === "checkout" && args.length === 3) {
    const html = await checkoutPage(args[0], args[1]);
    await writeFile(args[2], html, { flag: "wx" });
    return { checkout: args[2], network: "Arc Testnet", amountUsdc: "0.01" };
  }
  if (command === "verify" && args.length === 1) return verifyTransaction(args[0]);
  throw Error(usage);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const result = await main(process.argv.slice(2));
    console.log(typeof result === "string" ? result : JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Report command failed");
    process.exitCode = 1;
  }
}
