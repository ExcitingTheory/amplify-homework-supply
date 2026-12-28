// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

vi.mock("aws-cdk-lib", () => ({
  Fn: { join: (separator: string, parts: string[]) => parts.join(separator) },
}));

import { restrictUnitCreation } from "../../amplify/custom/unitCreateGuard/resource";

describe("restrictUnitCreation", () => {
  it("checks the caller's groups before the generated createUnit steps", () => {
    const resolver = {
      typeName: "Mutation",
      fieldName: "createUnit",
      requestMappingTemplate: "GENERATED",
    } as any;
    const other = {
      typeName: "Mutation",
      fieldName: "updateUnit",
      requestMappingTemplate: "OTHER",
    } as any;
    restrictUnitCreation({ "Mutation.updateUnit": other, "Mutation.createUnit": resolver });
    expect(other.requestMappingTemplate).toBe("OTHER");
    const template: string = resolver.requestMappingTemplate;
    expect(template).toContain('contains("Instructors")');
    expect(template).toContain('contains("Admins")');
    expect(template.indexOf("$util.unauthorized()")).toBeLessThan(
      template.indexOf("GENERATED"),
    );
  });

  it("fails the deployment rather than leaving creation open", () => {
    expect(() => restrictUnitCreation({})).toThrow(/createUnit resolver was not found/);
  });
});
