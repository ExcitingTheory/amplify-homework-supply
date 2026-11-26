import { describe, expect, it } from "vitest";
import { diagnosticUrl, redactDiagnosticUrls } from "../e2e/demos/networkDiagnostics";

describe("demo network diagnostics", () => {
  it("retains known endpoint paths without credentials, queries, or fragments", () => {
    expect(diagnosticUrl("https://user:password@example.test/graphql?token=secret#fragment"))
      .toBe("https://example.test/graphql");
    expect(diagnosticUrl("https://localhost:3000/api/content-completion?token=secret"))
      .toBe("https://localhost:3000/api/content-completion");
  });

  it("redacts object paths and signed URLs in browser errors", () => {
    const url = "https://bucket.example.test/protected/identity/files/private.pdf?signature=secret";
    expect(diagnosticUrl(url)).toBe("https://bucket.example.test/[path redacted]");
    expect(redactDiagnosticUrls(`Access to '${url}' from 'https://localhost:3000/' blocked by CORS policy`))
      .toBe("Access to 'https://bucket.example.test/[path redacted]' from 'https://localhost:3000' blocked by CORS policy");
  });
});
