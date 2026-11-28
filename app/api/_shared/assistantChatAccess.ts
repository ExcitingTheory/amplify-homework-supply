import type { AgentContext } from "./agentTools";

export function assistantChatOwnerFilter(ctx: AgentContext) {
  const ownerIds = ctx.ownerIds?.length ? ctx.ownerIds : [ctx.userId];
  return { or: ownerIds.map((owner) => ({ owner: { eq: owner } })) };
}

export function ownsAssistantChat(
  ctx: AgentContext,
  chat: { owner?: string | null },
): boolean {
  return !!chat.owner && (ctx.ownerIds?.length ? ctx.ownerIds : [ctx.userId]).includes(chat.owner);
}
