import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { cookies, headers } from "next/headers";
import InitColorSchemeScript from "@mui/material/InitColorSchemeScript";
import { SerwistProvider } from "@serwist/next/react";
import { SkipToMain } from "./SkipToMain";

export const metadata: Metadata = {
  title: "Homework Supply",
  description: "eLearning platform for instructors and learners",
  manifest: "/manifest.json",
  icons: {
    icon: "/static/favicon.ico",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#556cd6",
};

/**
 * Wrapped in Suspense so the static HTML shell can be pre-rendered with PPR.
 */
async function DynamicShell({
  children,
  nonce,
}: {
  children: React.ReactNode;
  nonce: string;
}) {
  await connection();

  return (
    <>
      {/* These elements are hoisted to <head> by Next.js */}
      <style
        nonce={nonce}
        suppressHydrationWarning
      >{`*, *::before, *::after { box-sizing: border-box; } body { margin: 0; -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale; }`}</style>
      <meta name="csp-nonce" content={nonce} />
      <SkipToMain />
      <SerwistProvider
        swUrl="/sw.js"
        cacheOnNavigation
        // No reload on reconnect: it threw away answers given offline before
        // they were uploaded. OfflineBanner uploads queued work instead.
        // (Serwist applies this even when the provider is disabled in dev.)
        reloadOnOnline={false}
        options={{ scope: "/" }}
        disable={process.env.NODE_ENV === "development"}
      >
        {children}
      </SerwistProvider>
    </>
  );
}

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [headerStore, cookieStore] = await Promise.all([headers(), cookies()]);
  const lang = headerStore.get("x-locale") ?? "en";
  const nonce = headerStore.get("x-nonce") || crypto.randomUUID();
  const savedScheme = cookieStore.get("mui-color-scheme")?.value;
  const scheme = savedScheme === "dark" || savedScheme === "light"
    ? savedScheme
    : undefined;

  return (
    <html
      lang={lang}
      data-mui-color-scheme={scheme}
      data-scroll-behavior="smooth"
      suppressHydrationWarning
    >
      <head>
        <style nonce={nonce}>{`:where(html,body){background:#fff} :where(html[data-mui-color-scheme="dark"],html[data-mui-color-scheme="dark"] body){background:#121212} @media (prefers-color-scheme:dark){:where(html:not([data-mui-color-scheme]),html:not([data-mui-color-scheme]) body){background:#121212}}`}</style>
      </head>
      <body>
        <InitColorSchemeScript attribute="data-mui-color-scheme" nonce={nonce} />
        <Suspense>
          <DynamicShell nonce={nonce}>{children}</DynamicShell>
        </Suspense>
      </body>
    </html>
  );
}
