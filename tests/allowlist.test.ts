import { describe, expect, it } from "vitest";
import { isAllowedEmail, normalizeEmail } from "@/lib/allowlist";

const ALLOWED = "owner@example.com";

describe("normalizeEmail", () => {
  it("trims surrounding spaces and lowercases uppercase characters", () => {
    expect(normalizeEmail("  Owner@Example.com ")).toBe("owner@example.com");
  });

  it("leaves an already-normalized address unchanged", () => {
    expect(normalizeEmail("owner@example.com")).toBe("owner@example.com");
  });
});

describe("isAllowedEmail", () => {
  it("accepts exact allowlisted email and case/space-padded variant", () => {
    expect(isAllowedEmail("owner@example.com", ALLOWED)).toBe(true);
    expect(isAllowedEmail("  Owner@Example.com ", ALLOWED)).toBe(true);
    expect(isAllowedEmail("owner@example.com", "  Owner@Example.com ")).toBe(
      true,
    );
  });

  it("refuses Gmail plus-aliases, dot-variants, and other addresses (AT-2 verbatim)", () => {
    expect(isAllowedEmail("owner+tag@example.com", ALLOWED)).toBe(false);
    expect(isAllowedEmail("owner.dot@example.com", ALLOWED)).toBe(false);
    expect(isAllowedEmail("other@example.com", ALLOWED)).toBe(false);
  });

  it("refuses header-injection payloads with embedded or boundary CR/LF and NUL", () => {
    expect(isAllowedEmail("owner@example.com\r\nbcc:x@y.z", ALLOWED)).toBe(
      false,
    );
    expect(isAllowedEmail("owner@example.com\r\n", ALLOWED)).toBe(false);
    expect(isAllowedEmail("\r\nowner@example.com", ALLOWED)).toBe(false);
    expect(isAllowedEmail("owner@example.com\n", ALLOWED)).toBe(false);
    expect(isAllowedEmail("owner@example.com\r", ALLOWED)).toBe(false);
    expect(isAllowedEmail("owner@example.com\0extra", ALLOWED)).toBe(false);
  });

  it("refuses commas and multiple addresses", () => {
    expect(isAllowedEmail("a@b.c,owner@example.com", ALLOWED)).toBe(false);
    expect(isAllowedEmail("owner@example.com,a@b.c", ALLOWED)).toBe(false);
    expect(isAllowedEmail("owner@example.com a@b.c", ALLOWED)).toBe(false);
  });

  it("refuses unicode homoglyphs and look-alike characters", () => {
    // Cyrillic small letter e (\u0435) in local part and a (\u0430) in domain
    expect(isAllowedEmail("ow\u0435r@example.com", ALLOWED)).toBe(false);
    expect(isAllowedEmail("owner@ex\u0430mple.com", ALLOWED)).toBe(false);
    // Fullwidth Latin small letter o (\uff4f)
    expect(isAllowedEmail("\uff4fwner@example.com", ALLOWED)).toBe(false);
  });

  it("refuses empty, nullish, and over-254-char inputs (including 300-char AT-2 input)", () => {
    expect(isAllowedEmail("", ALLOWED)).toBe(false);
    expect(isAllowedEmail("   ", ALLOWED)).toBe(false);
    expect(isAllowedEmail(null, ALLOWED)).toBe(false);
    expect(isAllowedEmail(undefined, ALLOWED)).toBe(false);

    const exact254 = `${"a".repeat(242)}@example.com`;
    expect(exact254.length).toBe(254);
    expect(isAllowedEmail(exact254, exact254)).toBe(true);

    const over254 = `${"a".repeat(243)}@example.com`;
    expect(over254.length).toBe(255);
    expect(isAllowedEmail(over254, over254)).toBe(false);

    const input300 = `${"a".repeat(288)}@example.com`;
    expect(input300.length).toBe(300);
    expect(isAllowedEmail(input300, ALLOWED)).toBe(false);
  });

  it("fails closed when allowed email is missing, undefined, or empty", () => {
    expect(isAllowedEmail("owner@example.com")).toBe(false);
    expect(isAllowedEmail("owner@example.com", undefined)).toBe(false);
    expect(isAllowedEmail("owner@example.com", "")).toBe(false);
    expect(isAllowedEmail("owner@example.com", "   ")).toBe(false);
  });
  it("refuses near-miss addresses that contain, extend, or truncate the allowed one (kills includes/startsWith/endsWith mutants)", () => {
    for (const input of [
      "xowner@example.com",
      "evilowner@example.com",
      "owner@example.com.evil.com",
      "owner@example.co",
      "owner@example.comx",
      "wner@example.com",
      "owner@sub.example.com",
    ]) {
      expect(isAllowedEmail(input, ALLOWED), input).toBe(false);
      expect(isAllowedEmail(input.toUpperCase(), ALLOWED), input.toUpperCase()).toBe(false);
    }
  });
});
