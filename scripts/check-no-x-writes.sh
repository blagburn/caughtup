#!/usr/bin/env bash
# X write guard (spec "CI", AT-6). caughtUp is strictly read-only on X.
#
# Usage: scripts/check-no-x-writes.sh [dir...]
#
# Exits 1 if any file under the given dirs mentions an X write host, write
# path, or write tool name (case-insensitive); 0 when clean; 2 on error.
#
# With no arguments it scans the repository except node_modules, .next, .git,
# specs/, and scripts/__fixtures__/, plus the three files that define the
# guard itself (this script, its unit test, and the test contract), since they
# must spell out the forbidden strings.
#
# Only the matched token is printed (grep -o), never the rest of the line.

set -euo pipefail

PATTERN='api\.x\.com|api\.twitter\.com|upload\.twitter\.com|upload\.x\.com'
PATTERN+='|/2/tweets|/likes|/retweets|/following|/dm_conversations|/dm_events|/bookmarks|/1\.1/statuses/update'
PATTERN+='|create_posts?|delete_post|unlike_post|like_post|repost|retweet|unfollow_user|follow_user'
PATTERN+='|send_dm|create_dm|dm_send|xchat_send'
# v1.1 write endpoints not covered above.
PATTERN+='|/1\.1/favorites/create|/1\.1/friendships/create|/1\.1/direct_messages|/1\.1/statuses/retweet'
# Client libraries that exist to post (none are dependencies of this app).
PATTERN+='|twitter-api-v2|twitter-api-sdk|agent-twitter-client'
# Web-client GraphQL write operations.
PATTERN+='|CreateTweet|FavoriteTweet|CreateRetweet|DeleteTweet'

GREP_EXCLUDES=(--exclude-dir=node_modules --exclude-dir=.next --exclude-dir=.git)

# Repo-relative paths skipped in the default (no-argument) scan.
DEFAULT_EXCLUDES=(
  node_modules
  .next
  .git
  specs
  scripts/__fixtures__
  scripts/check-no-x-writes.sh
  tests/x-write-guard.test.ts
  tests/CONTRACT.md
)

is_excluded() {
  local rel="$1" ex
  for ex in "${DEFAULT_EXCLUDES[@]}"; do
    [[ "$rel" == "$ex" ]] && return 0
  done
  return 1
}

# True if some excluded path lives underneath $1 (so $1 must be walked, not scanned whole).
contains_excluded() {
  local rel="$1" ex
  for ex in "${DEFAULT_EXCLUDES[@]}"; do
    [[ "$ex" == "$rel/"* ]] && return 0
  done
  return 1
}

targets=()

collect() {
  local dir="$1" entry rel
  for entry in "$dir"/* "$dir"/.[!.]* "$dir"/..?*; do
    [[ -e "$entry" || -L "$entry" ]] || continue
    rel="${entry#./}"
    if is_excluded "$rel"; then
      continue
    elif [[ -d "$entry" ]] && contains_excluded "$rel"; then
      collect "$entry"
    else
      targets+=("$entry")
    fi
  done
}

if [[ $# -gt 0 ]]; then
  targets=("$@")
else
  cd "$(dirname "${BASH_SOURCE[0]}")/.."
  collect .
fi

if [[ ${#targets[@]} -eq 0 ]]; then
  echo "check-no-x-writes: nothing to scan"
  exit 0
fi

set +e
matches="$(grep -rniIoE "${GREP_EXCLUDES[@]}" -e "$PATTERN" -- "${targets[@]}")"
status=$?
set -e

case "$status" in
  0)
    echo "check-no-x-writes: X write references found (caughtUp is read-only on X):" >&2
    printf '%s\n' "$matches" >&2
    exit 1
    ;;
  1)
    echo "check-no-x-writes: clean"
    exit 0
    ;;
  *)
    echo "check-no-x-writes: grep failed (status $status)" >&2
    exit 2
    ;;
esac
