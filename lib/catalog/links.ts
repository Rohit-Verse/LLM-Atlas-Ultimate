/** Where a model's own page is. */
export const modelHref = (id: string): string => `/models/${encodeURIComponent(id)}`;
/** Several models beside each other, each answering the same question. */
export const compareHref = (ids: readonly string[]): string => `/compare?models=${ids.map(encodeURIComponent).join(",")}`;
