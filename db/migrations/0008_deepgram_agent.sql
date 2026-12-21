-- Deepgram's Voice Agent (it runs Claude Haiku, its ears and its voice in one service) joins the
-- voice agents Meerkats staff can pick for a test call.

alter table crm.onboarding_sessions drop constraint onboarding_sessions_engine_check;
alter table crm.onboarding_sessions add constraint onboarding_sessions_engine_check
  check (engine in ('openai_realtime', 'claude_sarvam', 'claude_deepgram', 'deepgram_agent'));
