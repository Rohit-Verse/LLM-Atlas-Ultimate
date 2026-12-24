import * as React from "react";

/**
 * Two things React gets wrong while it takes over a page the server wrote, and
 * the scripts for it are still coming. Both only show now and then, in the built
 * app, and both go away when there is something in between.
 */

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
  return (
    <div className="contents">
      <Content>{children}</Content>
    </div>
  );
}

/**
 * What a layout or a frame puts its `children` in, inside an HTML element.
 *
 * Beside an `error.tsx` they come with that file's script, and until it is there
 * they are a promise. React then finds the promise while it is busy with the
 * element around it, and once the script has arrived begins that element again,
 * by now one step further down the page: it looks for a `<div>` among what is
 * inside the `<div>`, and gives up on all the server wrote (error 418). About
 * one first load in forty. The key keeps this from being left out.
 */
export function Content({ children }: { children: React.ReactNode }) {
  return <React.Fragment key="content">{children}</React.Fragment>;
}
