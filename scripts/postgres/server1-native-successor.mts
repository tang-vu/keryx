import assert from "node:assert/strict";
import { z } from "zod";
import { releaseSource } from "../redeploy-reviewed-roles.mjs";

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const commit = z.string().regex(/^[a-f0-9]{40}$/);
const reviewSchema = z.object({
  format: z.literal("keryx-server1-native-successor-v1"),
  predecessorCommit: commit, predecessorRolesSha256: hash,
  renewalAuthorizationSha256: hash, policySha256: hash,
  commit, tree: commit, buildId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  artifactDigest: hash, storageIdentityDigest: hash, runtimeEnvironmentSha256: hash,
  preparationSha256: hash, acceptanceEvidenceSha256: hash,
}).strict();

export type SuccessorReview = z.infer<typeof reviewSchema>;

export function verifySuccessorReview(value: unknown, expected: Omit<SuccessorReview, "format">) {
  const review = reviewSchema.parse(value);
  assert.notEqual(review.predecessorCommit, review.commit);
  assert.deepEqual(review, { format: "keryx-server1-native-successor-v1", ...expected });
  return review;
}

// Both role documents have already passed the reviewed PM2 schema. The only
// allowed differences in these process definitions are immutable source paths
// and the explicit build commit. Keep every feature, allowance and role flag.
export function verifySuccessorApps<T extends { name: string; args: string[] }>(
  previous: readonly T[], next: readonly T[], from: string, to: string,
) {
  assert.notEqual(from, to);
  const priorRoot = releaseSource(from), nextRoot = releaseSource(to);
  assert.deepEqual(previous.map(app => app.name).sort(), ["keryx", "keryx-a2a-worker"]);
  assert.equal(next.length, previous.length);
  for (const app of previous) {
    const args = app.args.map(arg => {
      if (arg === "KERYX_COMMIT=" + from) return "KERYX_COMMIT=" + to;
      if (arg.startsWith(priorRoot + "/")) return nextRoot + arg.slice(priorRoot.length);
      return arg;
    });
    assert.deepEqual(next.find(candidate => candidate.name === app.name), { ...app, args });
  }
}
