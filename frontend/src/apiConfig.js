import { resolveApiBaseUrl } from "./apiUrl";

export const API_BASE = resolveApiBaseUrl(
  import.meta.env.VITE_API_URL,
  import.meta.env.PROD
);
