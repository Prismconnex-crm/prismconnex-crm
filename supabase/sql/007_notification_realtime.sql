-- Private Supabase Realtime Broadcast access for CRM notifications.
-- Notification history is in the Prisma PostgreSQL database; this policy only
-- authorizes the private Realtime transport topic.
-- In the Supabase dashboard, disable "Allow public access" for Realtime.

drop policy if exists notifications_read_own_private_topic on realtime.messages;
create policy notifications_read_own_private_topic
  on realtime.messages
  for select
  to authenticated
  using (
    extension = 'broadcast'
    and realtime.topic() = 'notifications:' || (select auth.uid())::text
  );

drop policy if exists notifications_clients_cannot_broadcast on realtime.messages;
-- No INSERT policy is intentionally added: browser clients may subscribe, but
-- notification broadcasts can only be issued by the server using a secret key.
