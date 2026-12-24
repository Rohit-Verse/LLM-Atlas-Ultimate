/**
 * What a page or layout starts with when its content is a client component.
 *
 * Next puts the outermost element of each in a list. When that is a client
 * component whose script is still coming, React tries it again, and on the
 * second try it no longer counts its place in the list (the `Forked` mark is
 * dropped in `resetWorkInProgress`). Every id below it then differs from the
 * one the server gave, and menus lose the names that point at those ids. A
 * plain element in between is never tried again, and takes up no room.
 */
export function Root({ children }: { children: React.ReactNode }) {
  return <div className="contents">{children}</div>;
}
