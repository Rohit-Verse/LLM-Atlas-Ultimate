/**
 * Which files the agent has looked at, and what they said when it did.
 *
 * Overwriting or editing a file it has never read is refused: an edit built on
 * a guess at the file's contents is how working code gets clobbered. The text
 * is remembered too, because the user can edit the same file while the agent
 * works, and writing the agent's older copy back would undo them.
 */
export class SeenFiles {
  private files = new Map<string, string | null>();

  /** Read or written just now. Without the text, only that it was seen. */
  add(path: string, text?: string): void {
    this.files.set(path, text === undefined ? null : fingerprint(text));
  }

  has(path: string): boolean {
    return this.files.has(path);
  }

  delete(path: string): void {
    this.files.delete(path);
  }

  /** Someone else has changed the file since the agent last saw it. */
  changedSince(path: string, text: string): boolean {
    const then = this.files.get(path);
    return then != null && then !== fingerprint(text);
  }
}

function fingerprint(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return `${text.length}:${h}`;
}
