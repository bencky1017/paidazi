begin;
create table if not exists public.game_poker_rooms(
 code text primary key, channel_id uuid unique not null default gen_random_uuid(),
 title text not null, rev integer not null default 1,
 players jsonb not null, rules jsonb not null, history jsonb not null default '[]'
);
-- Preserve invitations issued before four-digit codes.
alter table public.game_poker_rooms add column if not exists legacy_code text;
create unique index if not exists game_poker_legacy on public.game_poker_rooms(legacy_code) where legacy_code is not null;
do $$
declare old_code text; next_code text;
begin
 for old_code in select code from public.game_poker_rooms where length(code)=10 loop
  select v::text into next_code from generate_series(1000,9999) v
   where not exists(select 1 from public.game_poker_rooms where code=v::text)
   order by random() limit 1;
  if next_code is null then raise exception '四位房间号已用完'; end if;
  update public.game_poker_rooms set legacy_code=old_code,code=next_code where code=old_code;
 end loop;
end $$;
alter table public.game_poker_rooms add column if not exists blocked jsonb not null default '[]';
create index if not exists game_poker_members on public.game_poker_rooms using gin(players jsonb_path_ops);
-- Older records used positions. Freeze those positions before allowing removals.
do $$
declare old public.game_poker_rooms; seats jsonb; names jsonb;
begin
 for old in select * from public.game_poker_rooms where not (players->0 ? 'id') for update loop
  select jsonb_agg(p||jsonb_build_object('id',gen_random_uuid()) order by pos) into seats
   from jsonb_array_elements(old.players) with ordinality a(p,pos);
  select jsonb_agg(jsonb_build_object('id',p->'id','name',p->'name') order by pos) into names
   from jsonb_array_elements(seats) with ordinality a(p,pos);
  update public.game_poker_rooms set players=seats,rev=rev+1,history=coalesce((
    select jsonb_agg(h||jsonb_build_object('seats',names) order by pos)
    from jsonb_array_elements(old.history) with ordinality a(h,pos)), '[]'::jsonb) where code=old.code;
 end loop;
end $$;
-- Only opaque change notifications may be read directly.
create table if not exists public.game_poker_events(id uuid primary key, rev integer not null);
alter table public.game_poker_rooms enable row level security;
alter table public.game_poker_events enable row level security;
revoke all on public.game_poker_rooms, public.game_poker_events from public, anon, authenticated;
grant select on public.game_poker_events to anon, authenticated;
drop policy if exists game_poker_watch on public.game_poker_events;
create policy game_poker_watch on public.game_poker_events for select to anon, authenticated using(true);
do $$ begin
 if exists(select from pg_publication where pubname='supabase_realtime')
 and not exists(select from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='game_poker_events') then
 alter publication supabase_realtime add table public.game_poker_events;
 end if;
end $$;

create or replace function public.game_poker_api(action text, room text, token text, expected int, payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 r public.game_poker_rooms;
 identity_hash text:=encode(sha256(convert_to(token,'UTF8')),'hex');
 me int; idx int; n int; i int; j int; x int; cap int;
 nm text:=btrim(payload->>'name'); cfg jsonb; item jsonb;
 amounts jsonb:='[]'; roster jsonb; total bigint:=0; cost bigint; extra bigint:=0;
begin
 if token is null or token !~ '^[a-f0-9]{64}$' or payload is null or jsonb_typeof(payload)<>'object' or length(payload::text)>12000
 or action is null or room is null then raise exception '请求无效'; end if;
 if action='list' then
  return coalesce((select jsonb_agg(jsonb_build_object('code',g.code,'title',g.title,
   'mode',g.rules->'mode','name',p->'name','rounds',jsonb_array_length(g.history))
   order by p->>'joined' desc nulls last,g.code)
   from public.game_poker_rooms g cross join lateral jsonb_array_elements(g.players) p
   where g.players @> jsonb_build_array(jsonb_build_object('owner',identity_hash))
   and p->>'owner'=identity_hash and not (g.blocked ? identity_hash)), '[]'::jsonb);
 end if;
 if action in ('create','add','bind','rename') and (action<>'bind' or payload->>'seat' is null)
 and coalesce(length(nm),0) not between 1 and 16 then raise exception '请填写玩家名（1–16 字）'; end if;
 if action='create' then
  if coalesce(length(btrim(payload->>'title')),0) not between 1 and 30 then raise exception '请填写房间名'; end if;
  -- Fast random attempts, then sample the remaining free numbers.
  for i in 1..12 loop
   if i<=8 then room:=(1000+floor(random()*9000)::int)::text;
   else
    select v::text into room from generate_series(1000,9999) v
     where not exists(select 1 from public.game_poker_rooms where code=v::text)
     order by random() limit 1;
    if room is null then raise exception '四位房间号已用完'; end if;
   end if;
  insert into public.game_poker_rooms(code,title,players,rules) values(room,btrim(payload->>'title'),
   jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'name',nm,'owner',identity_hash,'joined',now())),
   jsonb_build_object('mode',case when payload->>'mode'='mahjong' then 'mahjong' else 'poker' end,
    'decks',1,'removed',0,'free',0,'price',100,'base',100,
    'items','[{"name":"炸弹","price":500},{"name":"王炸","price":1000},{"name":"春天","price":1000}]'::jsonb,
    'tiles','[{"name":"杠","price":100},{"name":"花","price":100}]'::jsonb))
   on conflict(code) do nothing returning * into r;
   exit when found;
  end loop;
  if r.code is null then raise exception '建房繁忙，请重试'; end if;
 elsif action='read' then
  select * into r from public.game_poker_rooms where code=room or legacy_code=room;
 else
  select * into r from public.game_poker_rooms where code=room or legacy_code=room for update;
 end if;
 if r.code is null then raise exception '找不到房间，请核对房间号'; end if;
 if r.blocked ? identity_hash then raise exception '你已被移出该房间'; end if;
 n:=jsonb_array_length(r.players);
 select ord-1 into me from jsonb_array_elements(r.players) with ordinality a(p,ord) where p->>'owner'=identity_hash;
 if action='read' and expected=r.rev then return jsonb_build_object('same',true); end if;
 if action not in ('create','read') then
  if expected is distinct from r.rev then raise exception '房间已更新，请核对最新内容后再操作'; end if;
  if me is null and action<>'bind' then raise exception '请先绑定玩家'; end if;
  if action in ('bind','add') then
   if action='bind' and me is not null then raise exception '已绑定'; end if;
   if action='bind' and payload->>'seat' is not null then
    idx:=(payload->>'seat')::int;
    if idx<0 or idx>=n or r.players->idx ? 'owner' then raise exception '座位不可用'; end if;
   else
    if n>=32 then raise exception '房间已满'; end if;
    if exists(select from jsonb_array_elements(r.players) p where p->>'name'=nm) then raise exception '玩家名已存在'; end if;
    idx:=n;
    r.players:=r.players||jsonb_build_array(jsonb_build_object('name',nm,'id',gen_random_uuid()));
   end if;
   if action='bind' then
    me:=idx;
    r.players:=jsonb_set(r.players,array[idx::text],(r.players->idx)||jsonb_build_object('owner',identity_hash,'joined',now()));
   end if;
  elsif action='quit' then
   -- Release just this identity. Keep the seat, ID and all scores.
   r.players:=jsonb_set(r.players,array[me::text],(r.players->me)-'owner'-'joined');
   me:=null;
  elsif action='kick' then
   if me<>0 then raise exception '仅房主可移除玩家'; end if;
   idx:=(payload->>'index')::int;
   if idx is null or idx<1 or idx>=n then raise exception '无法移除此玩家'; end if;
   if r.players->idx ? 'owner' then
    r.blocked:=r.blocked||jsonb_build_array(r.players->idx->'owner');
   end if;
   r.players:=r.players-idx;
  elsif action='rename' then
   if exists(select from jsonb_array_elements(r.players) with ordinality a(p,ord)
    where ord<>me+1 and p->>'name'=nm) then raise exception '玩家名已存在'; end if;
   r.players:=jsonb_set(r.players,array[me::text,'name'],to_jsonb(nm));
  elsif action='rules' then
   cfg:=payload;
   if coalesce(cfg->>'mode','') not in ('poker','mahjong') or not (cfg ?& array['decks','removed','price','base','free','items','tiles'])
   or jsonb_typeof(cfg->'items')<>'array' or jsonb_typeof(cfg->'tiles')<>'array'
   or jsonb_array_length(cfg->'items')>12 or jsonb_array_length(cfg->'tiles')>12 then raise exception '规则无效'; end if;
   for item in select value from jsonb_array_elements(jsonb_build_array(cfg->'decks',cfg->'removed',cfg->'free',cfg->'price',cfg->'base')) loop
    if jsonb_typeof(item)<>'number' or item::text !~ '^[0-9]{1,8}$' then raise exception '请检查数量和价格'; end if;
   end loop;
   if (cfg->>'decks')::int not between 1 and 10 or (cfg->>'removed')::int>=54*(cfg->>'decks')::int or (cfg->>'free')::int>540 then raise exception '请检查副数、去牌及免计张数'; end if;
   for item in select value from jsonb_array_elements((cfg->'items')||(cfg->'tiles')) loop
    if coalesce(jsonb_typeof(item->'name'),'')<>'string' or length(btrim(item->>'name')) not between 1 and 12
    or coalesce(jsonb_typeof(item->'price'),'')<>'number' or (item->>'price') !~ '^[0-9]{1,8}$' then raise exception '请检查加分项名称与价格'; end if;
   end loop;
   r.rules:=cfg;
  elsif action='score' then
   cfg:=r.rules;
   idx:=(payload->>'winner')::int;
   if n<2 or jsonb_typeof(payload->'values') is distinct from 'array' or jsonb_array_length(payload->'values')<>n
   or coalesce(payload->>'method','') not in ('manual','auto') then raise exception '请核对玩家和分数'; end if;
   if payload->>'method'='auto' then
    if idx is null or idx<0 or idx>=n then raise exception '请选择赢家'; end if;
    item:=case when cfg->>'mode'='poker' then cfg->'items' else cfg->'tiles' end;
    if jsonb_typeof(payload->'counts') is distinct from 'array' or jsonb_array_length(payload->'counts')<>jsonb_array_length(item) then raise exception '请核对加分项'; end if;
    for j in 0..jsonb_array_length(item)-1 loop
     x:=(payload->'counts'->>j)::int;
     if x is null or x not between 0 and 99 then raise exception '加分次数应为 0–99'; end if;
     extra:=extra+x*(item->j->>'price')::bigint;
    end loop;
   end if;
   cap:=ceil((54*(cfg->>'decks')::int-(cfg->>'removed')::int)::numeric/n);
   for i in 0..n-1 loop
    x:=(payload->'values'->>i)::int;
    if x is null then raise exception '分数无效'; end if;
    if payload->>'method'='manual' then
     cost:=x;
    elsif i=idx then cost:=0;
    elsif cfg->>'mode'='poker' then
     if x not between 0 and cap then raise exception '超出手牌上限'; end if;
     cost:=-greatest(0,x-(cfg->>'free')::int)*(cfg->>'price')::bigint-extra;
    else
     if x not between 0 and 999 then raise exception '倍数应为 0–999'; end if;
     cost:=-x*(cfg->>'base')::bigint-case when x>0 then extra else 0 end;
    end if;
    total:=total+cost;
    amounts:=amounts||to_jsonb(cost);
   end loop;
   if payload->>'method'='auto' then amounts:=jsonb_set(amounts,array[idx::text],to_jsonb(-total));
   elsif total<>0 then raise exception '输赢合计须为零'; end if;
   if not exists(select from jsonb_array_elements_text(amounts) v where v::bigint>0) then raise exception '请填写本局输赢'; end if;
   select jsonb_agg(jsonb_build_object('id',p->'id','name',p->'name') order by ord) into roster
    from jsonb_array_elements(r.players) with ordinality a(p,ord);
   r.history:=r.history||jsonb_build_array(jsonb_build_object('seats',roster,'time',now(),'by',me,'rules',cfg,'detail',payload,'scores',amounts));
  elsif action in ('delete','undo') then
   idx:=case when action='undo' then jsonb_array_length(r.history)-1 else (payload->>'index')::int end;
   if idx is null or idx<0 or idx>=jsonb_array_length(r.history) then raise exception '找不到此局'; end if;
   if me<>0 and (r.players->me->>'id') is distinct from (r.history->idx->'seats'->((r.history->idx->>'by')::int)->>'id') then raise exception '仅房主或本局记录人可删除'; end if;
   r.history:=r.history-idx;
  elsif action='clear' then
   if me<>0 then raise exception '仅房主可清空记录'; end if;
   if payload->>'confirm' is distinct from r.code then raise exception '请核对房间号'; end if;
   r.history:='[]'::jsonb;
  else raise exception '操作无效'; end if;
  -- Seat zero carries host privileges. Historical rounds have their own seat order.
  if action in ('quit','bind') and not (r.players->0 ? 'owner') then
   select ord-1 into idx from jsonb_array_elements(r.players) with ordinality a(p,ord)
    where p ? 'owner' order by ord limit 1;
   if idx is not null then
    r.players:=jsonb_build_array(r.players->idx)||(r.players-idx);
    if action='bind' then me:=0; end if;
   end if;
  end if;
  r.rev:=r.rev+1;
  update public.game_poker_rooms set rev=r.rev,blocked=r.blocked,players=r.players,rules=r.rules,history=r.history where code=r.code;
 end if;
 if action<>'read' then
  insert into public.game_poker_events values(r.channel_id,r.rev) on conflict(id) do update set rev=excluded.rev;
 end if;
 select jsonb_agg(jsonb_build_object('id',p->'id','name',p->>'name','taken',p ? 'owner') order by ord) into roster from jsonb_array_elements(r.players) with ordinality a(p,ord);
 return jsonb_build_object('code',r.code,'title',r.title,'rev',r.rev,'channel',r.channel_id,'players',roster,'me',me,
 'rules',r.rules,'history',case when me is not null then r.history else '[]'::jsonb end);
end $$;
revoke all on function public.game_poker_api(text,text,text,int,jsonb) from public;
grant execute on function public.game_poker_api(text,text,text,int,jsonb) to anon, authenticated;
notify pgrst,'reload schema';
commit;
