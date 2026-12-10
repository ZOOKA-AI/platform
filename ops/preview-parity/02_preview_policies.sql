-- Preview only. 27 production policies recreated in Neon + 2 ported User policies.
-- Apply AFTER 01_preview_type_alignment.sql, otherwise the integration_connection policies
-- fail with: function app_is_member(character varying) does not exist.
-- Full generated list: /app/.agents/state/parity/02_preview_policies.sql (run artifact).
-- Ports: preview has no Supabase "auth" schema, so auth.uid() becomes app_private.session_user().
CREATE POLICY "User_self_read" ON public."User" AS PERMISSIVE FOR SELECT TO public
  USING (id = app_private."session_user"());
CREATE POLICY "User_self_update" ON public."User" AS PERMISSIVE FOR UPDATE TO public
  USING (id = app_private."session_user"()) WITH CHECK (id = app_private."session_user"());
