/** Testing Library, with what every page of the app has around it. */
import { render as plain, type RenderOptions } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";

export * from "@testing-library/react";

export const render = (ui: React.ReactElement, options?: RenderOptions) => plain(ui, { wrapper: TooltipProvider, ...options });
