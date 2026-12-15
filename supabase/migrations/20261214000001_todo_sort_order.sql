-- 할 일을 손으로 정한 순서(직접 정렬). 작은 수가 위.
-- 기본값은 만든 시각(ms)의 음수라, 새 할 일은 따로 쓰지 않아도 맨 위에 온다.
alter table public.todos add column if not exists sort_order bigint;

-- 있던 할 일은 만든 순서 그대로(최신이 위). updated_at이 바뀌지 않게 그 트리거만 잠깐 끈다.
alter table public.todos disable trigger todos_set_updated_at;
update public.todos set sort_order = (-(extract(epoch from created_at) * 1000))::bigint where sort_order is null;
alter table public.todos enable trigger todos_set_updated_at;

alter table public.todos
  alter column sort_order set default (-(extract(epoch from clock_timestamp()) * 1000))::bigint,
  alter column sort_order set not null;

create index if not exists todos_user_sort_idx on public.todos (user_id, sort_order);
