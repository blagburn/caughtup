# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-20

### Added

- MIT license and OSS-oriented documentation (README, CONTRIBUTING, SECURITY, PR template).
- Optional migration `20261221000000_oss_example_allowlist.sql` with a generic example allowlist row for fresh installs.
- Repository metadata in `package.json` (`license`, `repository`, `homepage`).

### Changed

- Specs, tests, and examples use generic placeholders instead of production project refs and personal emails.
- Removed local `verify/` screenshot artifacts from the tree.

### Notes

- Existing Supabase migrations are unchanged for already-deployed databases.
- Auth hardening and optional publishing runner remain documented in `specs/` for follow-up PRs.

[0.1.0]: https://github.com/blagburn/caughtup/releases/tag/v0.1.0