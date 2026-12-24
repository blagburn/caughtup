import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Masthead } from "@/components/edition/Masthead";
import { toEditionView } from "@/lib/edition-view";
import { buildValidEdition } from "./publish-fixtures";

const user = { email: "owner@example.com", app_metadata: { provider: "google" } };
describe("folio strip and account menu", () => {
  it("HF1 links the caughtUp wordmark to the fixed home path", () => {
    const html = renderToStaticMarkup(React.createElement(Masthead, { view: toEditionView(buildValidEdition()) }));
    expect(html).toMatch(/<a\b[^>]*href="\/"[^>]*>caughtUp<\/a>/);
  });
  it("HF2 links Archive and the previous issue or Latest edition as appropriate", async () => {
    const { FolioStrip } = await import("@/components/hub/FolioStrip");
    const previous = { date: "2026-11-27", slot: "morning" as const };
    const html = renderToStaticMarkup(React.createElement(FolioStrip, { user, page: "edition", previous }));
    expect(html).toMatch(/<a\b[^>]*href="\/archive"[^>]*>ARCHIVE<\/a>/);
    expect(html).toContain('href="/e/2026-11-27/morning"');
    expect(html).toContain("Fri, Nov 27");
    expect(html).toContain("Morning");
    const oldest = renderToStaticMarkup(React.createElement(FolioStrip, { user, page: "edition", previous: null }));
    expect(oldest).not.toContain('href="/e/');
    for (const page of ["archive", "settings"] as const) {
      const other = renderToStaticMarkup(React.createElement(FolioStrip, { user, page, previous: null }));
      expect(other).toMatch(/<a\b[^>]*href="\/"[^>]*>[^<]*LATEST EDITION[^<]*<\/a>/);
    }
  });
  it("HF3 uses details and summary with email, provider label, monogram and fixed links", async () => {
    const { AccountMenu } = await import("@/components/hub/AccountMenu");
    const { signInMethodLabel } = await import("@/lib/hub/account");
    for (const [provider, label] of [
      ["google", "Google"],
      ["email", "Email link"],
      ["x", "X"],
      ["twitter", "X"],
      ["other", "Signed in"],
      [undefined, "Signed in"],
    ] as const) {
      expect(signInMethodLabel(provider)).toBe(label);
      const html = renderToStaticMarkup(React.createElement(AccountMenu, { user: { ...user, app_metadata: { provider } } }));
      expect(html).toMatch(/<details\b[\s\S]*<summary\b[\s\S]*ACCOUNT[\s\S]*<\/summary>/);
      expect(html).toContain(user.email);
      expect(html).toContain(label);
      for (const href of ["/", "/archive", "/settings"]) expect(html).toContain(`href="${href}"`);
      expect(html).toMatch(/>O</);
      expect(html.match(/href="([^"]+)"/g)?.every((href: string) => ['href="/"', 'href="/archive"', 'href="/settings"'].includes(href))).toBe(true);
    }
  });
  it("HF4 signs out through a POST form and a submit button", async () => {
    const { AccountMenu } = await import("@/components/hub/AccountMenu");
    const html = renderToStaticMarkup(React.createElement(AccountMenu, { user }));
    const form = html.match(/<form\b[^>]*>[\s\S]*?<\/form>/)?.[0];
    expect(form).toBeDefined();
    expect(form).toContain('method="post"');
    expect(form).toContain('action="/auth/signout"');
    expect(form).toMatch(/<button\b[^>]*type="submit"[^>]*>Sign out<\/button>/);
    expect(html).not.toMatch(/<a\b[^>]*href="\/auth\/signout"/);
  });
  it("HF5 escapes hostile email text", async () => {
    const { AccountMenu } = await import("@/components/hub/AccountMenu");
    const html = renderToStaticMarkup(React.createElement(AccountMenu, { user: { ...user, email: "<img src=x onerror=alert(1)>@example.com" } }));
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;@example.com");
    expect(html).not.toMatch(/<img\b/);
    expect(html).not.toMatch(/<[^>]+\sonerror=/);
  });
  it("HF6 Latest edition names the newest edition, with a Reading line only for an older edition on screen", async () => {
    const { AccountMenu } = await import("@/components/hub/AccountMenu");
    const { FolioStrip } = await import("@/components/hub/FolioStrip");
    const latest = { date: "2026-11-28", slot: "evening" as const };
    const older = { date: "2026-11-26", slot: "morning" as const };
    const note = (html: string) => html.match(/<a class="hub-account-link" href="\/">([\s\S]*?)<\/a>/)?.[1] ?? "";

    const reading = note(renderToStaticMarkup(React.createElement(FolioStrip, { user, page: "edition", previous: null, current: older, latest })));
    expect(reading).toContain("Latest edition");
    expect(reading).toContain("Sat, Nov 28 · Evening");
    expect(reading).toContain("Reading: Thu, Nov 26 · Morning");
    expect(reading.indexOf("Sat, Nov 28 · Evening")).toBeLessThan(reading.indexOf("Reading:"));

    const newest = note(renderToStaticMarkup(React.createElement(FolioStrip, { user, page: "edition", previous: older, current: latest, latest })));
    expect(newest).toContain("Sat, Nov 28 · Evening");
    expect(newest).not.toContain("Reading:");

    const unknown = note(renderToStaticMarkup(React.createElement(FolioStrip, { user, page: "edition", previous: null, current: older, latest: null })));
    expect(unknown).toContain("The newest issue");
    expect(unknown).not.toContain("Reading:");
    expect(unknown).not.toContain("Thu, Nov 26");

    const archive = note(renderToStaticMarkup(React.createElement(FolioStrip, { user, page: "archive", previous: null, current: older, latest })));
    expect(archive).toContain("Sat, Nov 28 · Evening");
    expect(archive).not.toContain("Reading:");
    expect(note(renderToStaticMarkup(React.createElement(AccountMenu, { user })))).toContain("The newest issue");
  });
});

