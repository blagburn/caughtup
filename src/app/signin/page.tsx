import { allowGoogleSignInEnabled } from "@/lib/allowlist-user";
import { signinErrorMessage } from "@/lib/signin";
import { GoogleButton } from "./google-button";
import { SignInForm } from "./signin-form";
import { XButton } from "./x-button";
import styles from "./signin.module.css";

/*
 * X first, magic link fallback; Google only when ALLOW_GOOGLE_SIGNIN=true
 * (specs/x-sign-in.md C).
 */
export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string | string[] }>;
}) {
  const { error } = await searchParams;
  const errorMessage = signinErrorMessage(error);
  const showGoogle = allowGoogleSignInEnabled();

  return (
    <main className="container">
      <h1 className="masthead">caughtUp</h1>
      <p className="byline">Sign in to read today&apos;s edition.</p>
      <p className={styles.demoLink}>
        <a href="/demo">Preview a live demo edition →</a>
      </p>
      {errorMessage ? (
        <p role="alert" className={styles.error}>
          {errorMessage}
        </p>
      ) : null}
      <div className={styles.x}>
        <XButton />
      </div>
      {showGoogle ? (
        <div className={styles.google}>
          <GoogleButton />
        </div>
      ) : null}
      <p className={styles.divider}>Or email me a link</p>
      <SignInForm />
    </main>
  );
}