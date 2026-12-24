/** Addresses in Code. No imports, so any page can link to a project or a task. */
export const projectHref = (id: string): string => `/code/${encodeURIComponent(id)}`;

export const taskHref = (projectId: string, taskId: string): string => `${projectHref(projectId)}?task=${encodeURIComponent(taskId)}`;
