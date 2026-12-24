/**
 * Which project a chat is in, for somebody who is signed in.
 *
 * Their chats are on the server and their projects in this browser. The server
 * only takes projects it knows, and turned a chat in one of them away whole:
 * it was never saved. So who belongs where is kept beside the projects.
 */
const KEY = "atlas-chat-in-project";

function read(): Record<string, string> {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, string> | null) ?? {};
  } catch {
    return {};
  }
}

export const projectOfChat = (chatId: string): string | null => read()[chatId] ?? null;

export function putChatInProject(chatId: string, projectId: string | null | undefined): void {
  const { [chatId]: _, ...rest } = read();
  try {
    localStorage.setItem(KEY, JSON.stringify(projectId ? { ...rest, [chatId]: projectId } : rest));
  } catch {
    // Full: the chat itself is safe, it is only listed on its own.
  }
}
