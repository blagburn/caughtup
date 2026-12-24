// Static fixture for spec AT-6 (never imported or executed).
// Verifies scripts/check-no-x-writes.sh exits 1 on X write endpoints and MCP write tool names.
fetch("https://api.x.com/2/tweets", {method:"POST"});
const forbiddenMcpTool = "create_posts";
void forbiddenMcpTool;

// Fix round 1: each entry below must trip the guard on its own
// (tests/x-write-guard.test.ts checks them one at a time).
export const fixRound1Forbidden = [
  "POST /1.1/favorites/create.json",
  "POST /1.1/friendships/create.json",
  "POST /1.1/direct_messages/new.json",
  "POST /1.1/statuses/retweet/123.json",
  "import { TwitterApi } from 'twitter-api-v2'",
  "import { Client } from 'twitter-api-sdk'",
  "import { Scraper } from 'agent-twitter-client'",
  "operationName: 'CreateTweet'",
  "operationName: 'FavoriteTweet'",
  "operationName: 'CreateRetweet'",
  "operationName: 'DeleteTweet'",
];
