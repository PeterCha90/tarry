-- The 기억 screen now reads the Core PC's wiki (knowledge graph) through four new job kinds.
alter table public.agent_jobs drop constraint if exists agent_jobs_kind_check;
alter table public.agent_jobs add constraint agent_jobs_kind_check
  check (kind in (
    'chat', 'memory_list', 'memory_search', 'memory_delete', 'handoff',
    'wiki_graph', 'wiki_page', 'wiki_search', 'wiki_delete'
  ));
