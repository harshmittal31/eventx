const LOCAL_API_BASE = "http://localhost:5000/api";

export function resolveApiBaseUrl(configuredUrl, isProduction) {
  const value = typeof configuredUrl === "string" ? configuredUrl.trim() : "";

  if (!value) {
    if (isProduction) {
      throw new Error("VITE_API_URL must be set to the deployed API URL for production builds.");
    }
    return LOCAL_API_BASE;
  }

  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("VITE_API_URL must be an absolute HTTP(S) URL ending in /api.");
  }

  const hostname = url.hostname.toLowerCase();
  const isLoopback =
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname === "[::1]" ||
    /^127(?:\.\d{1,3}){3}$/.test(hostname);

  if (
    !["http:", "https:"].includes(url.protocol) ||
    !url.pathname.replace(/\/+$/, "").endsWith("/api") ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error("VITE_API_URL must be an absolute HTTP(S) URL ending in /api.");
  }

  if (isProduction && (url.protocol !== "https:" || isLoopback)) {
    throw new Error("Production VITE_API_URL must use HTTPS and must not point to localhost.");
  }

  return value.replace(/\/+$/, "");
}
