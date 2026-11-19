/**
 * @fileoverview CollaborationPlugin - Real-time collaborative editing with Yjs
 * @module CollaborationPlugin
 *
 * Uses Lexical's official CollaborationPlugin with proper context provider
 *
 * @example
 * ```tsx
 * const { provider } = useYjsUnit({ unitId: 'unit-1' });
 *
 * <LexicalComposer>
 *   <YjsCollaborationPlugin
 *     provider={provider}
 *     username="user@example.com"
 *     color="#3b82f6"
 *   />
 * </LexicalComposer>
 * ```
 */

import React from "react";
import { CollaborationPlugin } from "@lexical/react/LexicalCollaborationPlugin";
import { LexicalCollaboration } from "@lexical/react/LexicalCollaborationContext";
import type { Provider } from "@lexical/yjs";
import type { YjsDocProvider } from "@/yjs/YjsProvider";
import type { Doc } from "yjs";

export interface YjsCollaborationPluginProps {
  provider: YjsDocProvider | null;
  username: string;
  color?: string;
  shouldBootstrap?: boolean;
  cursorsContainerRef?: React.RefObject<HTMLDivElement | null>;
}

type ProviderEvent = "sync" | "status" | "update" | "reload";
type ProviderCallback = (...args: any[]) => void;

class LexicalYjsProviderAdapter implements Provider {
  readonly awareness: Provider["awareness"];
  private readonly callbacks = new Map<
    ProviderEvent,
    Map<ProviderCallback, ProviderCallback>
  >();

  constructor(private readonly provider: YjsDocProvider) {
    const awareness = provider.getAwareness();
    this.awareness = {
      getLocalState: () =>
        awareness.getLocalState() as ReturnType<
          Provider["awareness"]["getLocalState"]
        >,
      getStates: () =>
        awareness.getStates() as ReturnType<
          Provider["awareness"]["getStates"]
        >,
      on: (_type, callback) => awareness.on("update", callback),
      off: (_type, callback) => awareness.off("update", callback),
      setLocalState: (state) => awareness.setLocalState(state),
      setLocalStateField: (field, value) =>
        awareness.setLocalStateField(field, value),
    };
  }

  connect(): void {
    this.provider.reconnect();
  }

  disconnect(): void {
    this.provider.disconnect();
  }

  on(type: "sync", callback: (isSynced: boolean) => void): void;
  on(type: "status", callback: (event: { status: string }) => void): void;
  on(type: "update", callback: (update: unknown) => void): void;
  on(type: "reload", callback: (doc: Doc) => void): void;
  on(type: ProviderEvent, callback: ProviderCallback): void {
    const wrapped =
      type === "status"
        ? (status: string) => callback({ status })
        : callback;
    this.storeCallback(type, callback, wrapped);
    this.provider.on(type === "reload" ? "doc-reset" : type, wrapped);
  }

  off(type: "sync", callback: (isSynced: boolean) => void): void;
  off(type: "status", callback: (event: { status: string }) => void): void;
  off(type: "update", callback: (update: unknown) => void): void;
  off(type: "reload", callback: (doc: Doc) => void): void;
  off(type: ProviderEvent, callback: ProviderCallback): void {
    const callbacks = this.callbacks.get(type);
    const wrapped = callbacks?.get(callback);
    if (!wrapped) return;
    callbacks?.delete(callback);
    this.provider.off(type === "reload" ? "doc-reset" : type, wrapped);
  }

  private storeCallback(
    type: ProviderEvent,
    callback: ProviderCallback,
    wrapped: ProviderCallback,
  ): void {
    let callbacks = this.callbacks.get(type);
    if (!callbacks) {
      callbacks = new Map();
      this.callbacks.set(type, callbacks);
    }
    callbacks.set(callback, wrapped);
  }
}

/**
 * Collaboration plugin for real-time editing with Yjs
 *
 * Uses official Lexical CollaborationPlugin with LexicalCollaboration context provider
 */
export default function YjsCollaborationPlugin({
  provider,
  username,
  color = "#3b82f6",
  shouldBootstrap = true,
  cursorsContainerRef,
}: YjsCollaborationPluginProps) {
  // Create a provider factory for CollaborationPlugin
  const providerFactory = React.useCallback(
    (id: string, yjsDocMap: Map<string, any>): Provider => {
      // Guard instead of relying on the outer null-check — this hook must be
      // called unconditionally, so the null-provider case is offline mode and
      // this factory is never actually invoked by CollaborationPlugin then.
      if (!provider) {
        throw new Error(
          "YjsCollaborationPlugin: providerFactory called without a provider",
        );
      }
      const doc = provider.getDoc();

      // Add the Yjs document to the map
      yjsDocMap.set(id, doc);

      return new LexicalYjsProviderAdapter(provider);
    },
    [provider],
  );

  // Offline mode - no collaboration
  if (!provider) {
    return null;
  }

  return (
    <LexicalCollaboration>
      <CollaborationPlugin
        id="yjs-collaboration"
        providerFactory={providerFactory}
        shouldBootstrap={shouldBootstrap}
        username={username}
        cursorColor={color}
        cursorsContainerRef={
          cursorsContainerRef as React.RefObject<HTMLElement>
        }
        awarenessData={{ user: { name: username, color } }}
      />
    </LexicalCollaboration>
  );
}
