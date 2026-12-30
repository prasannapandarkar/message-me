# Akshay AI protection backlog

These features are proposed for future implementation. Monthly credits are
already implemented separately.

- **Shared rate limiting** — enforce per-user and global limits across local
  and hosted server instances. Add IP throttling at the hosting layer where available.
- **Request queue and concurrency limits** — bound simultaneous Gemini calls and
  queue size. Return a retryable response when capacity is full.
- **Duplicate request protection** — use a request ID and shared storage to avoid
  charging credits twice when a client retries the same message.
- **Monitoring** — track rejected requests, queue saturation, and provider errors
  without logging private prompts.

Verify burst traffic, concurrent credit deductions, retries, and instance restarts
before enabling these protections in production.
