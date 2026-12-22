-- ============================================================
-- Storage: escrita só para admin + leitura de `teachings` só com login
-- STATUS: APLICADO em produção em 22/12/2026 (SQL Editor) e conferido.
-- Auditoria de 12/2026, parte 3. Projeto Supabase: succhmnbajvbpmoqrktq
--
-- O QUE HAVIA (policies de storage.objects lidas em 22/12/2026)
--   1. "Allow authenticated users to upload"  INSERT  {authenticated}  WITH CHECK (true)
--      "Allow authenticated users to update"  UPDATE  {authenticated}  USING (true)
--      Qualquer conta logada podia criar e SOBRESCREVER arquivos em qualquer
--      bucket: os ensinamentos (`teachings`) e os dados do Guia (`guia-data`).
--      O leitor mostra o HTML que está no arquivo, então isso equivalia a
--      publicar código no site. Com o cadastro aberto, "conta logada" era
--      qualquer pessoa.
--   2. "Admins can manage teachings" (ALL) e "Admins can read all teachings"
--      decidiam quem é admin por auth.users.raw_user_meta_data->>'role', um
--      campo que o próprio usuário edita (auth.updateUser).
--   3. "Allow public read on teachings bucket"  SELECT  {public}
--      Só com a chave anon, sem login, baixava-se qualquer ensinamento.
--
--   Conferido na mesma data: todos os 1530 objetos de `teachings` e os 17 de
--   `guia-data` pertencem aos dois admins ou à service_role, e todas as contas
--   dos últimos 90 dias foram criadas pelo painel. Sem sinal de exploração.
--
-- O QUE ESTE ARQUIVO FAZ
--   - Escrita em `teachings` e `guia-data`: só public.is_admin().
--   - Leitura de `teachings`: só com login. O anon deixa de ler.
--   - `rec-audio` já tinha policies próprias (rec_audio_*): não muda.
--   - `guia-data` continua bucket público para leitura (o Guia lê sem login).
--
-- ENSAIADO ANTES: as mesmas instruções foram rodadas dentro de um bloco DO
-- que termina em erro (desfaz tudo), simulando os três papéis. Resultado:
--   anon                lê 1530 -> 0
--   usuário comum       lê 1530 -> 1530 | sobrescreve 1 -> 0 | cria: negado
--   admin               lê 1530 | sobrescreve teachings e guia: ok | cria: ok
--
-- NÃO COBRE: o bloqueio por volume/arquivo de cada usuário (user_permissions,
-- hoje vazia). Continua valendo só na tela e na busca; ver o Passo 2.
--
-- ANTES DE TUDO, no Dashboard: Authentication → Sign In / Providers →
-- "Allow new users to sign up": DESLIGAR. Os membros são criados pelo painel
-- (Edge Function admin-create-user, que não depende dessa opção).
-- ============================================================

BEGIN;

-- Escrita: só admin, só nos dois buckets de conteúdo.
DROP POLICY IF EXISTS "content_admin_insert" ON storage.objects;
CREATE POLICY "content_admin_insert" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id IN ('teachings', 'guia-data') AND public.is_admin());

DROP POLICY IF EXISTS "content_admin_update" ON storage.objects;
CREATE POLICY "content_admin_update" ON storage.objects
  FOR UPDATE TO authenticated
  USING      (bucket_id IN ('teachings', 'guia-data') AND public.is_admin())
  WITH CHECK (bucket_id IN ('teachings', 'guia-data') AND public.is_admin());

DROP POLICY IF EXISTS "content_admin_delete" ON storage.objects;
CREATE POLICY "content_admin_delete" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id IN ('teachings', 'guia-data') AND public.is_admin());

DROP POLICY IF EXISTS "Allow authenticated users to upload" ON storage.objects;
DROP POLICY IF EXISTS "Allow authenticated users to update" ON storage.objects;
DROP POLICY IF EXISTS "Admins can manage teachings"         ON storage.objects;
DROP POLICY IF EXISTS "Admins can read all teachings"       ON storage.objects;

-- Leitura de `teachings`: só logado.
DROP POLICY IF EXISTS "teachings_read_logged_in" ON storage.objects;
CREATE POLICY "teachings_read_logged_in" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'teachings');

DROP POLICY IF EXISTS "Allow public read on teachings bucket" ON storage.objects;

COMMIT;

-- ------------------------------------------------------------
-- TESTE LOGO DEPOIS
--   a) Logado como usuário comum: Ctrl+Shift+R, abrir um ensinamento, a
--      busca e uma apostila em PDF.
--   b) Sem login (deve dar 400; o Storage responde 400 quando a policy nega):
--        curl -s -o /dev/null -w '%{http_code}\n' \
--          -H "apikey: <anon>" -H "Authorization: Bearer <anon>" \
--          https://succhmnbajvbpmoqrktq.supabase.co/storage/v1/object/authenticated/teachings/mioshiec1/zyobun.html.json
--   c) Como admin: salvar uma correção pelo painel (grava em `teachings`).
--
-- ROLLBACK (volta exatamente ao estado de 22/12/2026)
--   BEGIN;
--   CREATE POLICY "Allow public read on teachings bucket" ON storage.objects
--     FOR SELECT TO public USING (bucket_id = 'teachings');
--   CREATE POLICY "Allow authenticated users to upload" ON storage.objects
--     FOR INSERT TO authenticated WITH CHECK (true);
--   CREATE POLICY "Allow authenticated users to update" ON storage.objects
--     FOR UPDATE TO authenticated USING (true);
--   CREATE POLICY "Admins can read all teachings" ON storage.objects
--     FOR SELECT TO public USING (bucket_id = 'teachings' AND EXISTS (
--       SELECT 1 FROM auth.users WHERE users.id = auth.uid()
--          AND (users.raw_user_meta_data ->> 'role') = 'admin'));
--   CREATE POLICY "Admins can manage teachings" ON storage.objects
--     FOR ALL TO public USING (bucket_id = 'teachings' AND EXISTS (
--       SELECT 1 FROM auth.users WHERE users.id = auth.uid()
--          AND (users.raw_user_meta_data ->> 'role') = 'admin'));
--   DROP POLICY IF EXISTS "teachings_read_logged_in" ON storage.objects;
--   DROP POLICY IF EXISTS "content_admin_insert" ON storage.objects;
--   DROP POLICY IF EXISTS "content_admin_update" ON storage.objects;
--   DROP POLICY IF EXISTS "content_admin_delete" ON storage.objects;
--   COMMIT;
--
-- POLICIES QUE FICAM (para o repositório registrar o que está no ar)
--   SELECT  "Allow authenticated users to read"   {authenticated}  true
--   SELECT  "teachings_read_logged_in"            {authenticated}  bucket_id = 'teachings'
--   SELECT  "rec_audio_read_authenticated"        {authenticated}  bucket_id = 'rec-audio'
--   INSERT/UPDATE/DELETE "content_admin_*"        {authenticated}  bucket in (teachings, guia-data) AND is_admin()
--   INSERT/UPDATE/DELETE "rec_audio_admin_*"      {authenticated}  bucket = 'rec-audio' AND is_admin()
--   "Service role full access 1riss06_0..3"       {service_role}   bucket_id = 'teachings'
-- ------------------------------------------------------------


-- ------------------------------------------------------------
-- PASSO 2 (OPCIONAL, só quando houver bloqueio em user_permissions)
-- ------------------------------------------------------------
-- A tentativa de 06/2026 colocou a subconsulta em user_permissions direto na
-- policy e negou leituras legítimas. Uma função SECURITY DEFINER consulta a
-- tabela com os direitos do dono e devolve só sim/não:
--
--   CREATE OR REPLACE FUNCTION public.can_read_teaching(obj_name text)
--   RETURNS boolean
--   LANGUAGE sql STABLE SECURITY DEFINER
--   SET search_path = public
--   AS $f$
--     SELECT auth.uid() IS NOT NULL
--        AND (public.is_admin() OR NOT EXISTS (
--              SELECT 1 FROM public.user_permissions up
--               WHERE up.user_id = auth.uid()
--                 AND up.volume  = split_part(obj_name, '/', 1)
--                 AND (up.files IS NULL
--                      OR regexp_replace(split_part(obj_name, '/', 2), '\.json$', '') = ANY (up.files))
--            ));
--   $f$;
--   REVOKE ALL ON FUNCTION public.can_read_teaching(text) FROM PUBLIC, anon;
--   GRANT EXECUTE ON FUNCTION public.can_read_teaching(text) TO authenticated;
--
--   ALTER POLICY "teachings_read_logged_in" ON storage.objects
--     USING (bucket_id = 'teachings' AND public.can_read_teaching(name));
--   ALTER POLICY "Allow authenticated users to read" ON storage.objects
--     USING (bucket_id <> 'teachings');
--
-- Antes de aplicar, confira em que formato user_permissions.files guarda o
-- nome do arquivo (com ou sem ".html") e ensaie como foi feito acima: um bloco
-- DO que aplica, testa com `set local role` e termina em RAISE EXCEPTION.
-- ============================================================
