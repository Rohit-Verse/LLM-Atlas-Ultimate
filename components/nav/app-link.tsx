"use client";

import * as React from "react";
import Link from "next/link";
import { enter } from "@/lib/nav/document-routes";

type LinkProps = React.ComponentProps<typeof Link>;

/**
 * A link that loads a new document where one is needed, and only there.
 *
 * Decided when it is clicked: the server cannot know what kind of document the
 * link will stand in. See `lib/nav/document-routes.ts`.
 */
export const AppLink = React.forwardRef<HTMLAnchorElement, LinkProps>(function AppLink({ href, onClick, ...rest }, ref) {
  const to = typeof href === "string" ? href : (href.pathname ?? "");
  return (
    <Link
      ref={ref}
      href={href}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || rest.target === "_blank") return;
        if (enter(to)) e.preventDefault();
      }}
      {...rest}
    />
  );
});

/**
 * For links that are on every page: the page behind one is fetched when the
 * pointer or the focus reaches it. Next fetches every link it can see, and
 * with the menu in view that was the script of Chat and of the whole course on
 * every page, for people who went to neither. The home page does the same.
 */
export const MenuLink = React.forwardRef<HTMLAnchorElement, LinkProps>(function MenuLink({ onPointerEnter, onFocus, ...rest }, ref) {
  const [near, setNear] = React.useState(false);
  return (
    <AppLink
      {...rest}
      ref={ref}
      prefetch={near ? undefined : false}
      onPointerEnter={(e) => {
        onPointerEnter?.(e);
        setNear(true);
      }}
      onFocus={(e) => {
        onFocus?.(e);
        setNear(true);
      }}
    />
  );
});
