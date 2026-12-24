import type { User } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import {
  canonicalXUserIdFromIdentities,
  isAllowedReader,
  isAllowedXUserId,
  parseAllowedXUserId,
  readerAuthConfigured,
  readerIdentitiesAccepted,
} from "@/lib/allowlist-user";

const X_ID = "4242424242";
const EMAIL = "owner@example.com";

function user(partial: Partial<User> & { identities?: User["identities"] }): User {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    aud: "authenticated",
    app_metadata: {},
    user_metadata: {},
    created_at: "",
    ...partial,
  } as User;
}

describe("parseAllowedXUserId / isAllowedXUserId", () => {
  it("accepts numeric ids up to 20 digits and refuses junk", () => {
    expect(parseAllowedXUserId(" 4242424242 ")).toBe("4242424242");
    expect(parseAllowedXUserId("")).toBeNull();
    expect(parseAllowedXUserId("abc")).toBeNull();
    expect(isAllowedXUserId("4242424242", X_ID)).toBe(true);
    expect(isAllowedXUserId("1", X_ID)).toBe(false);
  });
});

describe("canonicalXUserIdFromIdentities", () => {
  it("reads identity_data.sub from x and legacy twitter providers", () => {
    for (const provider of ["x", "twitter"] as const) {
      expect(
        canonicalXUserIdFromIdentities([
          { provider, identity_data: { sub: X_ID } },
        ]),
      ).toBe(X_ID);
    }
  });
});

describe("isAllowedReader", () => {
  it("allows allowlisted X sub or email", () => {
    const twitterUser = user({
      email: undefined,
      identities: [
        {
          provider: "twitter",
          identity_data: { sub: X_ID },
        },
      ] as unknown as User["identities"],
    });
    const emailUser = user({ email: EMAIL });
    expect(
      isAllowedReader(twitterUser, { allowedXUserId: X_ID, allowedEmail: EMAIL }),
    ).toBe(true);
    expect(
      isAllowedReader(emailUser, { allowedXUserId: X_ID, allowedEmail: EMAIL }),
    ).toBe(true);
    expect(
      isAllowedReader(twitterUser, { allowedXUserId: X_ID, allowedEmail: "" }),
    ).toBe(true);
  });
});

describe("readerAuthConfigured", () => {
  it("requires valid APP_ORIGIN and at least one allowlist env", () => {
    expect(
      readerAuthConfigured({
        appOrigin: "https://your-app.example.com",
        allowedXUserId: X_ID,
      }),
    ).toBe(true);
    expect(
      readerAuthConfigured({
        appOrigin: "https://your-app.example.com",
        allowedEmail: EMAIL,
      }),
    ).toBe(true);
    expect(
      readerAuthConfigured({
        appOrigin: "https://your-app.example.com",
        allowedEmail: "",
        allowedXUserId: "",
      }),
    ).toBe(false);
  });
});

describe("readerIdentitiesAccepted", () => {
  it("requires allowlisted sub on twitter and verified email on google", () => {
    expect(
      readerIdentitiesAccepted(
        [{ provider: "twitter", identity_data: { sub: X_ID } }],
        { allowedXUserId: X_ID },
      ),
    ).toBe(true);
    expect(
      readerIdentitiesAccepted(
        [
          {
            provider: "google",
            identity_data: { email_verified: true, email: EMAIL },
          },
        ],
        { allowedEmail: EMAIL },
      ),
    ).toBe(true);
    expect(
      readerIdentitiesAccepted(
        [{ provider: "twitter", identity_data: { sub: "999" } }],
        { allowedXUserId: X_ID },
      ),
    ).toBe(false);
  });

  it("accepts allowlisted sub on x provider identity", () => {
    expect(
      readerIdentitiesAccepted(
        [{ provider: "x", identity_data: { sub: X_ID } }],
        { allowedXUserId: X_ID },
      ),
    ).toBe(true);
  });
});