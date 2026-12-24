/** Addresses of projects. No imports, so any page can link to one. */
export const PROJECTS_HREF = "/projects";
export const projectPageHref = (id: string): string => `${PROJECTS_HREF}/${encodeURIComponent(id)}`;
