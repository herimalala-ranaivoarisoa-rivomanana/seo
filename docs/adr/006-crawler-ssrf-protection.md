# ADR-006: Crawler SSRF Protection via Allowlist + Private IP Blocking

**Status**: Accepted (Phase 0 validated, 2026-12-11)

## Context

Crawler fetches arbitrary URLs. SSRF vulnerability could expose internal services.

## Decision

`SsrfProtectionService` validates every URL before fetch:

1. DNS resolution → IP address
2. Block private ranges (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 127.0.0.0/8, 169.254.0.0/16, ::1, fc00::/7)
3. Block link-local, multicast, reserved
4. Allowlist for known-safe domains (optional per org)
5. Timeout: 10s connect, 30s read
6. Max redirects: 5
7. Re-validate on every redirect hop; pin resolved IP for the connection (DNS-rebinding mitigation)

## Consequences

- Strong SSRF mitigation
- Configurable per organization
- DNS rebinding attacks mitigated by IP pinning + re-validation
- Adds latency to each fetch
