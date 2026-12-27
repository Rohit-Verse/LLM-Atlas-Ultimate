import type { Server } from "node:http";

export const RUNNER_VERSION: string;
export const DEFAULT_PORT: number;
export const DEFAULT_ORIGINS: string[];

export interface RunnerOptions {
  root: string;
  token?: string;
  origins?: string[];
  readOnly?: boolean;
  noExec?: boolean;
  port?: number;
  host?: string;
  shell?: string | boolean;
  terminalShell?: string;
  noChrome?: boolean;
  chromeHeadless?: boolean;
  chromeProfile?: string;
}

export interface Runner {
  server: Server;
  port: number;
  token: string;
  root: string;
  url: string;
  close(): Promise<void>;
}

export function createRunner(opts: RunnerOptions): Promise<Runner>;
