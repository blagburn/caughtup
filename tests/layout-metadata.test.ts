import { describe, expect, it, vi } from "vitest";
import { metadata } from "@/app/layout";

vi.mock("next/font/google", () => ({
  Playfair_Display: () => ({
    className: "mock-playfair",
    variable: "--font-playfair",
    style: { fontFamily: "Playfair Display" },
  }),
  Libre_Caslon_Text: () => ({
    className: "mock-caslon",
    variable: "--font-caslon",
    style: { fontFamily: "Libre Caslon Text" },
  }),
  Libre_Franklin: () => ({
    className: "mock-franklin",
    variable: "--font-franklin",
    style: { fontFamily: "Libre Franklin" },
  }),
}));

describe("root layout metadata (spec AT-5)", () => {
  it("sets robots index:false and follow:false", () => {
    expect(metadata).toBeDefined();
    expect(typeof metadata.robots).toBe("object");
    expect(metadata.robots).not.toBeNull();

    const robotsMeta = metadata.robots as {
      index?: boolean;
      follow?: boolean;
    };
    expect(robotsMeta.index).toBe(false);
    expect(robotsMeta.follow).toBe(false);
  });

  it("omits OpenGraph and Twitter card metadata completely", () => {
    expect(metadata.openGraph).toBeUndefined();
    expect(metadata.twitter).toBeUndefined();

    if (metadata.other && typeof metadata.other === "object") {
      const customKeys = Object.keys(metadata.other).map((k: string) =>
        k.toLowerCase(),
      );
      for (const key of customKeys) {
        expect(key.startsWith("og:")).toBe(false);
        expect(key.startsWith("twitter:")).toBe(false);
      }
    }
  });
});
