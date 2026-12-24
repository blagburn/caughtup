import { describe, expect, it } from "vitest";
import { classifyPath } from "@/lib/route-policy";

describe("classifyPath", () => {
  it("classifies exact public routes (and trailing slash variants) as 'public'", () => {
    expect(classifyPath("/signin")).toBe("public");
    expect(classifyPath("/signin/")).toBe("public");
    expect(classifyPath("/demo")).toBe("public");
    expect(classifyPath("/demo/")).toBe("public");
    expect(classifyPath("/auth/callback")).toBe("public");
    expect(classifyPath("/auth/callback/")).toBe("public");
    expect(classifyPath("/api/editions")).toBe("public");
    expect(classifyPath("/api/editions/")).toBe("public");
    expect(classifyPath("/api/taste")).toBe("public");
    expect(classifyPath("/api/taste/")).toBe("public");
    expect(classifyPath("/api/config")).toBe("public");
    expect(classifyPath("/api/config/")).toBe("public");
  });

  it("classifies every protected page path from spec AT-1 verbatim as 'page'", () => {
    const pagePaths: readonly string[] = [
      "/",
      "/archive",
      "/e/2026-11-20/morning",
      "/e/x/y",
      "/admin",
      "/signinX",
      "/_next/../archive",
      "/archive?x=1",
    ];
    for (const pathname of pagePaths) {
      expect(classifyPath(pathname)).toBe("page");
    }
  });

  it("classifies every protected API path from spec AT-1 verbatim as 'api'", () => {
    const apiPaths: readonly string[] = [
      "/api/anything",
      "/api/editions-admin",
      "/api/editions/123",
      "/api",
      "/api/",
    ];
    for (const pathname of apiPaths) {
      expect(classifyPath(pathname)).toBe("api");
    }
  });

  it("blocks prefix, case, and dot-segment traversal tricks on public routes", () => {
    expect(classifyPath("/SIGNIN")).toBe("page");
    expect(classifyPath("/signin/extra")).toBe("page");
    expect(classifyPath("/auth/callback/extra")).toBe("page");
    expect(classifyPath("/signin/../archive")).toBe("page");
    expect(classifyPath("/api/editions/../secret")).toBe("api");
    expect(classifyPath("/api/votes")).toBe("api");
    expect(classifyPath("/api/votes/")).toBe("api");
    expect(classifyPath("/api/taste-admin")).toBe("api");
    expect(classifyPath("/api/taste/x")).toBe("api");
    expect(classifyPath("/api/taste/../votes")).toBe("api");
    expect(classifyPath("/api/taste/../secret")).toBe("api");
    // Uppercase /API/TASTE must never be public (route-policy matches /api/ case-sensitively -> "page" or "api")
    expect(classifyPath("/API/TASTE")).not.toBe("public");
    expect(["api", "page"]).toContain(classifyPath("/API/TASTE"));
  });

  it("classifies /auth/google (and trailing slash) as 'public' and keeps variants protected (AT-G4)", () => {
    expect(classifyPath("/auth/google")).toBe("public");
    expect(classifyPath("/auth/google/")).toBe("public");
    expect(classifyPath("/auth/googleX")).toBe("page");
    expect(classifyPath("/auth/google/x")).toBe("page");
    expect(classifyPath("/AUTH/google")).toBe("page");
  });

  it("classifies /auth/x (and trailing slash) as 'public' and keeps variants protected (AT-X4)", () => {
    expect(classifyPath("/auth/x")).toBe("public");
    expect(classifyPath("/auth/x/")).toBe("public");
    expect(classifyPath("/auth/xX")).toBe("page");
    expect(classifyPath("/auth/x/evil")).toBe("page");
    expect(classifyPath("/AUTH/x")).toBe("page");
  });
});
