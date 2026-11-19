import React, { useState, useSyncExternalStore } from "react";
import { rewardsConnection } from "../code/rewards-connection";

export function RewardsConnectionPanel() {
  const state = useSyncExternalStore(
    rewardsConnection.subscribe,
    rewardsConnection.getSnapshot,
    rewardsConnection.getSnapshot,
  );
  const [backend, setBackend] = useState("https://homework.supply");
  const [error, setError] = useState("");
  const connected = !!state.username;

  return (
    <section
      aria-label="Real rewards account"
      style={{ padding: 16, borderBottom: "1px solid #888", fontSize: 13 }}
    >
      <strong>Real rewards account (separate from story users)</strong>
      <p role={state.status === "error" ? "alert" : "status"}>
        {state.message}
      </p>
      {connected ? (
        <>
          <p>
            {state.username} on {state.backend}
            {state.expiresAt &&
              ` · Reconnect after ${new Date(state.expiresAt).toLocaleTimeString()}`}
          </p>
          <button
            type="button"
            onClick={() => void rewardsConnection.sync()}
            disabled={state.status === "syncing"}
          >
            Retry sync
          </button>{" "}
          <button type="button" onClick={rewardsConnection.disconnect}>
            Disconnect rewards
          </button>
        </>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setError("");
            try {
              rewardsConnection.connect(backend);
            } catch (cause) {
              setError(
                cause instanceof Error ? cause.message : "Could not connect.",
              );
            }
          }}
        >
          <label>
            Homework Supply instance{" "}
            <input
              type="url"
              required
              value={backend}
              disabled={state.status === "connecting"}
              onChange={(event) => setBackend(event.target.value)}
              placeholder="https://school.homework.supply"
              style={{ maxWidth: "100%" }}
            />
          </label>{" "}
          {state.status === "connecting" ? (
            <button type="button" onClick={rewardsConnection.disconnect}>
              Cancel connection
            </button>
          ) : (
            <button type="submit">Connect rewards account</button>
          )}
        </form>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
