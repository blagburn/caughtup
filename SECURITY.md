# Security policy

## Supported versions

Security fixes are applied on the default branch (`main`). There are no long-term release branches for 0.1.x yet.

## Reporting a vulnerability

**Please do not open a public GitHub issue for security bugs.**

Email the repository owner with:

- A description of the issue and impact
- Steps to reproduce
- Affected paths or versions (commit SHA if possible)

We will acknowledge receipt and work on a fix on a private timeline. Coordinated disclosure is appreciated.

## Scope

This app is designed for a **single allowlisted operator**. Threat models assume:

- Untrusted visitors must not sign in or read private data
- Publish and taste APIs must reject unauthenticated or wrong-user traffic
- No writes to X from this codebase (`npm run check:x` enforces read-only X references)

Self-hosters are responsible for securing env vars (`CAUGHTUP_PUBLISH_TOKEN`, DB URLs), Supabase dashboard access, and deployment configuration.