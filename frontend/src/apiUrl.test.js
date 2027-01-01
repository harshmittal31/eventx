import { describe, expect, test } from "vitest";
import { resolveApiBaseUrl } from "./apiUrl";

describe("resolveApiBaseUrl", () => {
  test("uses localhost only for development when no URL is configured", () => {
    expect(resolveApiBaseUrl("", false)).toBe("http://localhost:5000/api");
    expect(() => resolveApiBaseUrl("", true)).toThrow(/VITE_API_URL must be set/);
  });

  test("requires an HTTPS non-loopback API URL for production", () => {
    expect(resolveApiBaseUrl("https://api.example.test/api/", true))
      .toBe("https://api.example.test/api");
    expect(() => resolveApiBaseUrl("http://api.example.test/api", true)).toThrow(/HTTPS/);
    expect(() => resolveApiBaseUrl("https://localhost:5000/api", true)).toThrow(/localhost/);
  });

  test("rejects malformed URLs and URLs that expose credentials", () => {
    expect(() => resolveApiBaseUrl("api.example.test/api", false)).toThrow(/absolute HTTP\(S\) URL/);
    expect(() => resolveApiBaseUrl("https://user:password@api.example.test/api", false))
      .toThrow(/absolute HTTP\(S\) URL/);
    expect(() => resolveApiBaseUrl("https://api.example.test/v1", false))
      .toThrow(/ending in \/api/);
  });
});
