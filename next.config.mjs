import path from "node:path";

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Allow parallel dev servers (or dev + build) without fighting over .next:
  // set NEXT_DIST_DIR to give a server its own build directory.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  reactStrictMode: true,
  // Off the bottom left, where Chat and Code keep the account.
  devIndicators: { position: "bottom-right" },
  eslint: {
    // Don't fail a production build on lint.
    //
    // This said "Lint is run separately in CI", which was not true: no workflow
    // ran lint, and `npm run lint` could not have linted anything anyway —
    // `eslint` is installed but the repo has no ESLint config, so the
    // deprecated `next lint` drops into its interactive setup prompt instead.
    // Corrected rather than deleted, because the setting itself is still the
    // one we want: type errors fail the build (see `typescript` below), style
    // findings should not.
    ignoreDuringBuilds: true,
  },
  typescript: {
    // Keep type-safety strict at build time.
    ignoreBuildErrors: false,
  },
  experimental: {
    optimizePackageImports: ["lucide-react", "recharts", "framer-motion"],
    // How long a page that was visited or fetched ahead opens without asking
    // again. Pages are built ahead and look for newer models and stories by
    // themselves once they are open.
    staleTimes: { dynamic: 60, static: 900 },
  },
  webpack(config, { isServer, webpack }) {
    // The shell of Chat's terminal is made for browsers and still asks for this one part of Node.
    if (!isServer) config.plugins.push(new webpack.NormalModuleReplacementPlugin(/^node:zlib$/, path.resolve(import.meta.dirname, "lib/shims/zlib.ts")));
    return config;
  },
  async redirects() {
    // Addresses that were kept, bookmarked or linked to before their pages were joined.
    return [
      { source: "/leaderboard/:path*", destination: "/models", permanent: true },
      { source: "/hub", destination: "/models", permanent: true },
      { source: "/vault", destination: "/models?settings=keys", permanent: true },
      { source: "/datasets", destination: "/projects", permanent: true },
      { source: "/notebooks", destination: "/projects", permanent: true },
      { source: "/code/projects", destination: "/projects", permanent: true },
      { source: "/news", has: [{ type: "query", key: "a", value: "(?<story>.+)" }], destination: "/news/:story", permanent: false },
      { source: "/docs", destination: "/models?ask=help", permanent: true },
    ];
  },
  async headers() {
    // Node in the browser needs a document that is cut off from others. Every page
    // with Atlas's menu is one, so that going from Code to the news and back is
    // no new document and stops nothing. The list and the reasons are in
    // `lib/nav/document-routes.ts`; its test compares the two.
    //
    // `credentialless` lets pictures from elsewhere in, without cookies. Safari
    // does not know it: there Code alone gets the strict kind, as before.
    return [
      {
        source: "/:page(account|admin|artifact|bench|chat|code|compare|cost|flow|learn|models|news|playground|projects|prompt|router)/:path*",
        headers: [
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          { key: "Cross-Origin-Embedder-Policy", value: "credentialless" },
        ],
      },
      // A worker (Python, reading an office file) is refused by such a page unless its script says the same.
      { source: "/_next/static/:path*", headers: [{ key: "Cross-Origin-Embedder-Policy", value: "credentialless" }] },
      {
        source: "/_next/static/:path*",
        has: [{ type: "header", key: "user-agent", value: "(?!.*(?:Chrome|Chromium|Android)).*Safari.*" }],
        headers: [{ key: "Cross-Origin-Embedder-Policy", value: "require-corp" }],
      },
      {
        source: "/code/:path*",
        has: [{ type: "header", key: "user-agent", value: "(?!.*(?:Chrome|Chromium|Android)).*Safari.*" }],
        headers: [{ key: "Cross-Origin-Embedder-Policy", value: "require-corp" }],
      },
    ];
  },
};

export default nextConfig;
