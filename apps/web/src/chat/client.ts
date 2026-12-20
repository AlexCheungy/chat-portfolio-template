import type { ChatEvent, ChatRequest, ThreadResponse } from "../contract";
import { createApiClient } from "./api-client";

export interface ChatClient {
  ask(req: ChatRequest, signal: AbortSignal): AsyncIterable<ChatEvent>;
  /** The saved thread, or null when it's gone or not this visitor's. */
  thread(threadId: string, signal: AbortSignal): Promise<ThreadResponse | null>;
  notify(threadId: string, email: string, signal: AbortSignal): Promise<void>;
  /** Opens the thread of a reply-email link: its id, or null when the link is invalid or expired. */
  reopen(token: string, signal: AbortSignal): Promise<string | null>;
}

export const getChatClient = (): ChatClient => createApiClient();
