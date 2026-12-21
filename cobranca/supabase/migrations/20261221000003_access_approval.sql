-- =============================================================================
-- Aprovação de acessos: pedidos pendentes, recusa e registro de quem revisou
-- =============================================================================

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('pending', 'rejected', 'viewer', 'operator', 'admin'));

alter table public.profiles
  add column if not exists reviewed_by uuid references auth.users (id) on delete set null,
  add column if not exists reviewed_at timestamptz;

-- Mantém as regras de antes (só admin muda papel; sempre resta um admin)
-- e registra quem aprovou/recusou e quando.
create or replace function private.guard_profile_role()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.role is distinct from old.role then
    if (select auth.uid()) is not null and not private.has_role('admin') then
      raise exception 'Apenas administradores podem alterar papéis';
    end if;
    if old.role = 'admin'
       and (select count(*) from public.profiles where role = 'admin') <= 1 then
      raise exception 'O sistema precisa de pelo menos um administrador';
    end if;
    new.reviewed_by := (select auth.uid());
    new.reviewed_at := now();
  end if;
  return new;
end;
$$;

create index if not exists profiles_pending_idx on public.profiles (created_at) where role = 'pending';
