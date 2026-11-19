"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { fetchAuthSession, getCurrentUser } from "aws-amplify/auth";
import outputs from "../../../amplify_outputs.json";
import {
  isStorybookOrigin,
  REWARDS_CONNECTION_TYPE,
  type RewardsCredentials,
} from "@/utils/storybookRewards";

export default function RewardsAuthorization() {
  const params = useSearchParams();
  const t = useTranslations("pages.storybookRewards");
  const origin = params.get("origin") ?? "";
  const connectionId = params.get("connection") ?? "";
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const valid =
    isStorybookOrigin(origin) && /^[a-f0-9-]{36}$/.test(connectionId);

  async function approve() {
    setBusy(true);
    setError("");
    try {
      if (!valid || !window.opener) throw new Error(t("invalid"));
      const [session, user] = await Promise.all([
        fetchAuthSession(),
        getCurrentUser(),
      ]);
      const token = session.tokens?.idToken;
      const exp = token?.payload.exp;
      if (!token || typeof exp !== "number" || exp * 1000 <= Date.now()) {
        throw new Error(t("expired"));
      }
      const credentials: RewardsCredentials = {
        type: REWARDS_CONNECTION_TYPE,
        connectionId,
        endpoint: outputs.data.url,
        token: token.toString(),
        expiresAt: exp * 1000,
        username: user.signInDetails?.loginId ?? user.username,
      };
      window.opener.postMessage(credentials, origin);
    } catch (cause) {
      console.error("[Storybook Rewards] Authorization failed:", cause);
      setError(cause instanceof Error ? cause.message : t("failed"));
      setBusy(false);
    }
  }

  return (
    <section style={{ padding: 24, maxWidth: 640, margin: "0 auto" }}>
      <h1>{t("title")}</h1>
      {valid ? (
        <>
          <p>{t("approveOrigin", { origin })}</p>
          <p>{t("explanation")}</p>
          <p>{t("tokenWarning")}</p>
          <button type="button" onClick={() => void approve()} disabled={busy}>
            {t("approve")}
          </button>{" "}
          <button type="button" onClick={() => window.close()}>
            {t("cancel")}
          </button>
        </>
      ) : (
        <p role="alert">{t("invalid")}</p>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
