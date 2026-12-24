import { beforeEach } from "vitest";
import { resetPublishRateLimitForTests, resetVoteRateLimitForTests } from "@/lib/publish/rate-limit";

// Every test starts with empty rate-limit buckets and the real clock.
beforeEach(() => {
  resetPublishRateLimitForTests();
  resetVoteRateLimitForTests();
});
