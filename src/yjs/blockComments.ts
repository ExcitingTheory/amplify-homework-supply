/**
 * Block comment threads stored in a Y.Map, shared by any Yjs document
 * (student workbooks and collaborative unit authoring).
 *
 * @module blockComments
 */

import type * as Y from "yjs";

export interface CommentReply {
  id: string;
  author: string;
  authorRole: string;
  displayName?: string;
  text: string;
  createdAt: string;
}

export interface CommentThread {
  id: string;
  blockId: string;
  author: string;
  authorRole: string;
  displayName?: string;
  text: string;
  replies: CommentReply[];
  resolved: boolean;
  createdAt: string;
}

export interface CommentAuthor {
  username: string;
  role: string;
  displayName?: string;
}

/** Comment operations consumed by comment hooks and UI. */
export interface BlockCommentStore {
  getCommentsMap(): Y.Map<CommentThread>;
  getComments(blockId?: string): CommentThread[];
  addComment(blockId: string, text: string): CommentThread | null;
  replyToComment(threadKey: string, text: string): void;
  resolveThread(threadKey: string, resolved?: boolean): void;
}

/** Y.Map key for a thread; also the `threadKey` accepted by reply/resolve. */
export function commentThreadKey(blockId: string, threadId: string): string {
  return `${blockId}-${threadId}`;
}

export class YMapBlockCommentStore implements BlockCommentStore {
  constructor(
    private readonly commentsMap: Y.Map<CommentThread>,
    private readonly getAuthor: () => CommentAuthor,
    private readonly onMutate?: () => void,
  ) {}

  getCommentsMap(): Y.Map<CommentThread> {
    return this.commentsMap;
  }

  getComments(blockId?: string): CommentThread[] {
    const threads: CommentThread[] = [];
    this.commentsMap.forEach((thread) => {
      if (!blockId || thread.blockId === blockId) {
        threads.push(thread);
      }
    });
    return threads;
  }

  addComment(blockId: string, text: string): CommentThread {
    const author = this.getAuthor();
    const thread: CommentThread = {
      id: crypto.randomUUID(),
      blockId,
      author: author.username,
      authorRole: author.role,
      displayName: author.displayName,
      text,
      replies: [],
      resolved: false,
      createdAt: new Date().toISOString(),
    };

    this.commentsMap.set(commentThreadKey(blockId, thread.id), thread);
    this.onMutate?.();
    return thread;
  }

  replyToComment(threadKey: string, text: string): void {
    const thread = this.commentsMap.get(threadKey);
    if (!thread) return;

    const author = this.getAuthor();
    const reply: CommentReply = {
      id: crypto.randomUUID(),
      author: author.username,
      authorRole: author.role,
      displayName: author.displayName,
      text,
      createdAt: new Date().toISOString(),
    };

    this.commentsMap.set(threadKey, {
      ...thread,
      replies: [...thread.replies, reply],
    });
    this.onMutate?.();
  }

  resolveThread(threadKey: string, resolved: boolean = true): void {
    const thread = this.commentsMap.get(threadKey);
    if (!thread) return;

    this.commentsMap.set(threadKey, { ...thread, resolved });
  }
}
