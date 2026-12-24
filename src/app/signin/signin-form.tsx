"use client";

import { useActionState } from "react";
import { signInAction, type SignInState } from "./actions";

const initialState: SignInState = { message: null };

export function SignInForm() {
  const [state, formAction, pending] = useActionState(
    signInAction,
    initialState,
  );

  return (
    <form action={formAction} className="card ui">
      <label htmlFor="email">Email</label>
      <div>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          required
          maxLength={254}
        />{" "}
        <button type="submit" disabled={pending}>
          Send sign-in link
        </button>
      </div>
      {state.message ? <p role="status">{state.message}</p> : null}
    </form>
  );
}
