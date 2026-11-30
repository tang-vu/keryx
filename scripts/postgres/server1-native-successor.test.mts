import { describe, expect, it, vi } from "vitest";
import { verifySuccessorApps, verifySuccessorReview, type SuccessorReview } from "./server1-native-successor.mts";

// The deployment module also loads a Linux absolute path for its operator CLI.
vi.mock("../redeploy-reviewed-roles.mjs", () => ({
  releaseSource: (commit: string) => "/root/.local/share/keryx-releases/"+commit+"/source",
}));

const before = "a".repeat(40), after = "b".repeat(40), sha = "1".repeat(64);
const expected = {
  predecessorCommit: before, predecessorRolesSha256: sha, renewalAuthorizationSha256: sha, policySha256: sha,
  commit: after, tree: "c".repeat(40), buildId: "synthetic-104", artifactDigest: sha,
  storageIdentityDigest: sha, runtimeEnvironmentSha256: sha, preparationSha256: sha, acceptanceEvidenceSha256: sha,
};
const grant: SuccessorReview = {format:"keryx-server1-native-successor-v1", ...expected};

describe("protected native successor review", () => {
  it("binds each original, target and acceptance field", () => {
    expect(verifySuccessorReview(grant, expected)).toEqual(grant);
    for (const key of Object.keys(expected)) {
      expect(() => verifySuccessorReview({...grant, [key]:"wrong"}, expected)).toThrow();
    }
    expect(() => verifySuccessorReview({...grant, funding:true}, expected)).toThrow();
    expect(() => verifySuccessorReview({...grant, commit:before}, {...expected, commit:before})).toThrow();
  });

  it("allows only source path and commit substitutions on the original roles", () => {
    const root = "/root/.local/share/keryx-releases/";
    const apps = (commit: string) => ["keryx","keryx-a2a-worker"].map(name => ({
      name, cwd:"/root/keryx", args:["KERYX_COMMIT="+commit, "KERYX_DECISION_BRIEF=0", root+commit+"/source/bin"],
    }));
    const original = apps(before), target = apps(after);
    verifySuccessorApps(original, target, before, after);
    for (const invalid of [
      [], [target[0],target[0]], [...target,{name:"private",cwd:"/root/keryx",args:[]}],
      [{...target[0],cwd:"/tmp"},target[1]], [{...target[0],args:[...target[0].args,"--extra"]},target[1]],
      [original[0],target[1]],
    ]) expect(() => verifySuccessorApps(original, invalid, before, after)).toThrow();
  });
});
