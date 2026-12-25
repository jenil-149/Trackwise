-- Fix drifted CHECK constraints on public.extension_pairing_codes.
-- Root cause: Live Supabase Cloud (pboswzutagzaxtqbbgvs) applied an earlier draft of
-- 0010_readiness_and_exports.sql where:
--   1) extension_pairing_codes_iv_check required char_length(iv) >= 1 even when consumed_at
--      is set, causing public.claim_extension_pairing_code() (which wipes iv = '') to fail
--      with SQLSTATE 23514 / PostgREST HTTP 400 on every claim attempt.
--   2) extension_pairing_codes_encrypted_session_check capped length at 8192 instead of 16384.
-- This migration is forward-only and idempotent. Does not alter RLS policies or RPC grants.

ALTER TABLE public.extension_pairing_codes
    DROP CONSTRAINT IF EXISTS extension_pairing_codes_iv_check,
    ADD CONSTRAINT extension_pairing_codes_iv_check
        CHECK (consumed_at IS NOT NULL OR char_length(iv) BETWEEN 1 AND 128);

ALTER TABLE public.extension_pairing_codes
    DROP CONSTRAINT IF EXISTS extension_pairing_codes_encrypted_session_check,
    ADD CONSTRAINT extension_pairing_codes_encrypted_session_check
        CHECK (
            (consumed_at IS NOT NULL AND encrypted_session = '' AND iv = '')
            OR (consumed_at IS NULL AND char_length(encrypted_session) BETWEEN 1 AND 16384)
        );
