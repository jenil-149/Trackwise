-- Trackwise Sprint 4 hotfix: unquote PL/pgSQL search_path schema list so pgvector `vector` type resolves
-- across both `public` and `extensions` schemas in Supabase PostgreSQL.

ALTER FUNCTION public.upsert_user_knowledge_chunks(JSONB)
    SET search_path = public, extensions;

ALTER FUNCTION public.upsert_curated_knowledge_chunks(JSONB)
    SET search_path = public, extensions;
