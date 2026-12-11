# ADR-009: Encrypted API Credentials with AES-256-GCM

**Status**: Accepted (Phase 0 validated, 2026-12-11)

## Context

Store OAuth tokens and API keys for GSC, GA4, Shopify, WordPress. Credentials must be encrypted at rest (SPEC.md §2: encryption of API credentials at rest).

## Decision

`ApiCredential.encryptedData` stores AES-256-GCM ciphertext. The key is derived from `ENCRYPTION_MASTER_KEY` (rotated annually). Per-credential IV and authTag are stored in separate columns (`iv`, `authTag`). Decryption happens only in worker processes, never logged. Key rotation runs as a BullMQ re-encryption job.

## Consequences

- Credentials unreadable if the database is leaked
- Key rotation via re-encryption job
- Separate IV per credential prevents pattern analysis
- Master key management is critical (HSM/KMS in production)
- Encrypted fields cannot be queried/filtered in SQL
