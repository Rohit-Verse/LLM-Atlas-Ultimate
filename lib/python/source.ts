/**
 * The Python that runs in the browser, for Chat and Code: Python 3.13 with the
 * scientific packages compiled for it. Everything else comes from PyPI.
 *
 * The line after it (314) starts only in a module worker, and what the bundler
 * makes of ours is a classic one.
 *
 * Only an address, because a worker reads it as well.
 */
export const PYODIDE_URL = "https://cdn.jsdelivr.net/pyodide/v0.29.5/full/";
