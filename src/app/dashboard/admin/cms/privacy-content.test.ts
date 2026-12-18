import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { FEE_CONSENT_POLICY_VERSION } from "@/domain/fee-consent";
import {
  buildPrivacyPolicyContent,
  PrivacyPolicyVersionRequiredError,
} from "./privacy-content";

describe("CMS privacy-policy publication", () => {
  it("publishes a body and a new version together from a versionless section", () => {
    const content = buildPrivacyPolicyContent(
      "Final approved policy",
      { body: "Draft" },
      "2026-12-19",
    );

    expect(content).toEqual({
      body: "Final approved policy",
      policy_version: "2026-12-19",
    });
  });

  it("preserves the existing policy version across a later body-only edit", () => {
    const existing = {
      body: "Approved body",
      policy_version: FEE_CONSENT_POLICY_VERSION,
    };

    const content = buildPrivacyPolicyContent("A later wording correction", existing);

    expect(content.policy_version).toBe(FEE_CONSENT_POLICY_VERSION);
    expect(content.body).toBe("A later wording correction");
  });

  it("refuses a first publication with a missing or empty version", () => {
    expect(() =>
      buildPrivacyPolicyContent("Draft", { body: "Draft" }),
    ).toThrow(PrivacyPolicyVersionRequiredError);
    expect(() =>
      buildPrivacyPolicyContent("Draft", { body: "Draft" }, "   "),
    ).toThrow("A policy version is required to publish the Privacy Policy.");
  });

  it("renders an explicit, labelled policy-version input in the admin editor", () => {
    const source = fs.readFileSync(
      path.resolve(process.cwd(), "src/app/dashboard/admin/cms/page.tsx"),
      "utf8",
    );

    expect(source).toContain('htmlFor="privacy-policy-version"');
    expect(source).toContain('id="privacy-policy-version"');
    expect(source).toContain("setPrivacyPolicyVersion");
  });

  it("keeps the server and CMS versions exactly aligned", () => {
    const content = buildPrivacyPolicyContent(
      "Approved body",
      { policy_version: FEE_CONSENT_POLICY_VERSION },
    );

    expect(content.policy_version).toBe(FEE_CONSENT_POLICY_VERSION);
  });
});
