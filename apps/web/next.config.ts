import type { NextConfig } from "next";
import { loadEnvFile } from "node:process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isAppLocale } from "./lib/locale";
import { shareSecurityHeaders, webSecurityHeaders } from "./lib/security-headers";

try {
  loadEnvFile(resolve(dirname(fileURLToPath(import.meta.url)), "../../.env"));
} catch (error) {
  if (
    !(error instanceof Error) ||
    !("code" in error) ||
    error.code !== "ENOENT"
  ) {
    throw error;
  }
}

const demo = process.env.NEXT_PUBLIC_PORTFOLIO_DEMO === "true";
const staticLocale = process.env.MASSAGE_NOTE_STATIC_LOCALE;
if (staticLocale && (demo || !isAppLocale(staticLocale))) {
  throw new Error("MASSAGE_NOTE_STATIC_LOCALE requires a supported locale and the business build");
}
const staticExport = demo || Boolean(staticLocale);
const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  output: staticExport ? "export" : "standalone",
  ...(demo ? { distDir: ".next-demo", trailingSlash: true, basePath: process.env.NEXT_PUBLIC_APP_BASE_PATH ?? "" } : {}),
  ...(staticLocale ? { distDir: ".next-cloudflare", assetPrefix: `/_mn-assets/${staticLocale}` } : {}),
  outputFileTracingRoot: resolve(dirname(fileURLToPath(import.meta.url)), "../.."),
  transpilePackages: ["@massage-note/contracts"],
  ...(!staticExport && { async rewrites() {
    const apiProxyTarget = process.env.API_PROXY_TARGET;
    if (!apiProxyTarget) {
      return [];
    }

    return [
      {
        source: "/api/:path*",
        destination: `${apiProxyTarget}/api/:path*`,
      },
    ];
  } }),
  ...(!staticExport && { async headers() {
    const apiBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:4000/api/v1";
    const apiOrigin = /^https?:\/\//.test(apiBaseUrl) ? new URL(apiBaseUrl).origin : "";
    const toHeaders = (values: Record<string, string>) => Object.entries(values).map(([key, value]) => ({ key, value }));
    return [
      { source: "/(.*)", headers: toHeaders(webSecurityHeaders(apiOrigin, process.env.NODE_ENV === "production")) },
      { source: "/share/:path*", headers: toHeaders(shareSecurityHeaders) },
    ];
  } }),
};

export default nextConfig;
