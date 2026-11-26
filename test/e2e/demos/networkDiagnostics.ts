import type { Page, Request } from "@playwright/test";

export function diagnosticUrl(value: string): string {
  const url = new URL(value);
  const path = url.pathname === "/"
    ? ""
    : url.pathname === "/graphql" || url.pathname === "/api/content-completion"
      ? url.pathname
      : "/[path redacted]";
  return `${url.origin}${path}`;
}

export function redactDiagnosticUrls(message: string): string {
  return message.replace(/https?:\/\/[^\s"'<>]+/g, (url) => diagnosticUrl(url));
}

export function trackNetworkDiagnostics(page: Page): () => void {
  const pending = new Set<Request>();
  const describe = (request: Request) =>
    `${request.method()} ${diagnosticUrl(request.url())}`;

  page.on("request", (request) => {
    if (
      ["fetch", "xhr"].includes(request.resourceType()) &&
      ["POST", "PUT", "PATCH", "DELETE"].includes(request.method())
    ) {
      pending.add(request);
    }
  });
  page.on("requestfinished", (request) => pending.delete(request));
  page.on("requestfailed", (request) => {
    pending.delete(request);
    if (!["fetch", "xhr"].includes(request.resourceType())) return;
    const error = request.failure()?.errorText;
    console.error(`[demo network] ${describe(request)} failed: ${error ? redactDiagnosticUrls(error) : "unknown browser error"}`);
  });
  page.on("response", (response) => {
    if (
      response.status() >= 400 &&
      ["fetch", "xhr"].includes(response.request().resourceType())
    ) {
      console.error(`[demo network] ${describe(response.request())} returned HTTP ${response.status()}`);
    }
  });
  page.on("console", (message) => {
    if (message.type() === "error" && /blocked by CORS policy/i.test(message.text())) {
      console.error(`[demo network] ${redactDiagnosticUrls(message.text())}`);
    }
  });

  return () => {
    for (const request of pending) {
      console.error(`[demo network] Still pending: ${describe(request)}`);
    }
  };
}
