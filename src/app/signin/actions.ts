"use server";

import { withMinimumDuration } from "@/lib/min-duration";
import {
  NEUTRAL_MESSAGE,
  SIGN_IN_MIN_RESPONSE_MS,
  requestMagicLink,
} from "@/lib/signin";
import { createClient } from "@/lib/supabase/server";

export interface SignInState {
  message: string | null;
}

/**
 * Server action behind the /signin form. The allowlist check happens inside
 * requestMagicLink before the Supabase client is even created. Every path
 * takes at least SIGN_IN_MIN_RESPONSE_MS and ends in the same neutral text,
 * so neither the response nor its timing reveals whether an address is on
 * the list.
 */
export async function signInAction(
  _previous: SignInState,
  formData: FormData,
): Promise<SignInState> {
  return withMinimumDuration(async () => {
    try {
      const raw = formData.get("email");
      return await requestMagicLink(typeof raw === "string" ? raw : null, {
        allowedEmail: process.env.ALLOWED_EMAIL,
        appOrigin: process.env.APP_ORIGIN,
        signInWithOtp: async (params) => {
          const supabase = await createClient();
          return supabase.auth.signInWithOtp(params);
        },
      });
    } catch {
      return { message: NEUTRAL_MESSAGE };
    }
  }, SIGN_IN_MIN_RESPONSE_MS);
}
