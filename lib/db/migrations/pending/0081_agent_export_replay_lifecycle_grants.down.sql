-- Revert only the lifecycle permissions introduced by 0081.
REVOKE UPDATE ("responseBody"), DELETE ON public."AgentExportReplay" FROM zooka_app, zooka_runtime;
