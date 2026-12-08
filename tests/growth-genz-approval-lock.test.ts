import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Under the Pin design lock every account publishes Gen-Z Editorial, so no
// approval path may still reject it for non-SayTwist accounts.
describe("Gen-Z approval rule honors the design lock", () => {
  for (const file of ["lib/growth/publishing/service.ts", "lib/growth/approvals/service.ts", "lib/growth/viral/source-publishing.ts"]) {
    it(file + " gates the main-account-only rule on the lock", () => {
      const lines = readFileSync(file, "utf8").split("\n").filter(line => line.includes("belongs only to the main SayTwist account"));
      expect(lines.length).toBeGreaterThan(0);
      for (const line of lines) expect(line).toContain("!pinDesignRestrictionEnabled()");
    });
  }
});
