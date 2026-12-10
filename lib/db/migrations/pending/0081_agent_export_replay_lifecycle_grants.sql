-- The replay claim commits before provider work; only its response can later be
-- finalized. Keep owner/key/fingerprint immutable and retain the existing RLS.
GRANT UPDATE ("responseBody"), DELETE ON public."AgentExportReplay" TO zooka_app, zooka_runtime;
