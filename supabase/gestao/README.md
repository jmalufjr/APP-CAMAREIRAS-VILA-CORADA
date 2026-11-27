# Schema `gestao` (área Gestão)

Esta pasta guarda o SQL que cria, confere e desfaz o schema `gestao`, a "gaveta" de banco da área `/gestao`.
Os arquivos são **gerados** por script a partir da estrutura final do sistema de origem (`vila-corada@00ec988`), sem as
tabelas antigas que o código nunca usou. Não edite à mão: uma mudança aqui é uma mudança no gerador.

Nada desta pasta é aplicado sozinho. Ela não é lida por `supabase db push`, não está em `supabase/migrations/` nem em
`supabase/producao/`, e o `supabase/config.toml` e o `supabase/schema.sql` do projeto não foram alterados.

## A regra que não pode ser quebrada

**Nunca conceder `USAGE` no schema `gestao` a `anon` ou `authenticated`.** As 38 tabelas têm RLS ligado e
**nenhuma** política: só o `service_role` (usado pelo servidor da área) e o dono do schema enxergam os dados. Quem
protege a área é a soma de três coisas: ninguém além do `service_role` tem `USAGE` no schema, RLS sem política, e
nenhum privilégio de tabela, sequence ou função para `PUBLIC`, `anon` e `authenticated`. Colocar `gestao` em
"Exposed schemas" da Data API só é seguro enquanto essas três continuarem valendo (o `03` confere).

Também não há `ALTER DEFAULT PRIVILEGES`: um objeto novo criado em `gestao` nasce sem acesso para ninguém além do
dono, e precisa de `GRANT` explícito para o `service_role`.

## O que há no schema

| Objeto | Quantidade |
|---|---|
| Tabelas (todas com RLS ligado, 0 políticas) | 38 |
| Enums | 4 |
| Sequences (2 próprias e 2 de coluna identity) | 4 |
| Constraints (PK, UNIQUE, CHECK e FK) | 307 |
| Chaves estrangeiras (todas entre tabelas de `gestao`) | 55 |
| Índices | 107 |
| Funções (41 `security definer`) | 48 |
| Gatilhos | 19 |

Nenhum objeto de `gestao` referencia `auth.users`, e nada em `gestao` depende de objeto de `public`, `auth` ou
`storage`. A única chamada para fora é `auth.role()`, em 5 funções, que só conferem se quem chama é o `service_role`.
44 funções têm `search_path` fixo em `gestao`, 3 em vazio, e uma (`prevent_financial_physical_delete`) não
fixa `search_path`, igual à origem.

## Arquivos e ordem de aplicação

| Ordem | Arquivo | O que faz | Escreve? |
|---|---|---|---|
| 1 | `00-preflight-somente-leitura.sql` | Confere que o banco está como se espera e tira a fotografia de "antes" | não |
| 2 | `01-gestao-estrutura.sql` | Cria o schema, enums, sequences, tabelas, constraints, índices, funções, gatilhos e liga o RLS | sim, só em `gestao` |
| 3 | `02-gestao-permissoes.sql` | Concede ao `service_role` o mesmo acesso da origem e fecha tudo para os demais | sim, só em `gestao` |
| 4 | `03-gestao-verificacao.sql` | Confere contagens, privilégios e tira a fotografia de "depois" | não |
| desfazer | `99-gestao-rollback.sql` | Confere que nada de fora depende de `gestao` e apaga o schema | sim, só em `gestao` |

Regras de aplicação:

1. Rodar o `00`. Toda linha com `ok = false` é motivo para parar. Guardar a fotografia.
2. Rodar o `01` e o `02` **na mesma transação**. O `01` começa com `create schema gestao` sem `if not exists`: se o
   schema já existir, falha de propósito e nada é criado. Fora de transação o `01` aborta no primeiro bloco.
3. A transação começa com a guarda de banco certo (este SQL nunca roda no banco do sistema de origem):

   ```sql
   begin;
   do $$ begin
     if to_regclass('public.ota_settlement_batches') is not null or to_regclass('public.profiles') is null then
       raise exception 'BANCO_ERRADO';
     end if;
   end $$;
   -- conteúdo do 01-gestao-estrutura.sql
   -- conteúdo do 02-gestao-permissoes.sql
   commit;
   ```

4. Rodar o `03`. Toda linha com `ok = false` é motivo para parar e desfazer com o `99`. A fotografia tem de sair
   idêntica à do `00` (os objetos de `gestao` ficam fora dela de propósito).
5. Só depois disso `gestao` pode ser acrescentado a "Exposed schemas" da Data API, pelo painel, mudando só esse campo.

O `01` e o `02` não copiam dados. A cópia dos dados é outro passo, com ferramenta própria, fora deste repositório.

### Fim de linha: aplicar o conteúdo que está no git

Os arquivos são gravados com fim de linha LF. Num clone do Windows com `core.autocrlf` ligado, a cópia de trabalho
pode vir com CRLF, e o texto das funções entraria no banco diferente do original. Aplique o conteúdo do git
(`git show <commit>:supabase/gestao/01-gestao-estrutura.sql`) e confira o SHA-256 abaixo antes de aplicar. O `03`
acusa se algum corpo de função entrou com CR (linhas 29 e 30).

| Arquivo | SHA-256 (conteúdo com LF) |
|---|---|
| `00-preflight-somente-leitura.sql` | `eb10ec722ebc17b76658407675d57d659dcea3d878860bcfdcf3a57fc64bfe2c` |
| `01-gestao-estrutura.sql` | `c282dfa9f09248454e8143b6a4ea29a8bbc462405aef671bbe45f20f1bd30980` |
| `02-gestao-permissoes.sql` | `60bb2112104d9838f550a1c579cc059c4de59ce89c0c15598b1626f405f7e5a0` |
| `03-gestao-verificacao.sql` | `94ca9c9b42c98c44fe6db8bc746548f0029f272573481d9159b17a199f82d239` |
| `99-gestao-rollback.sql` | `79021dfb078ffe53b123d99a32e2604d594e2d3766cb0ad4d0942454ed2da4e8` |

## Ambiente local

O ambiente local do projeto não inclui `gestao` por padrão. Para ter a área no Supabase local:

1. Subir o Supabase local com os schemas padrão (`supabase start`). Não ponha `gestao` na lista antes de o schema
   existir: a API local subiria apontando para um schema inexistente.
2. Aplicar o `01` e o `02` em uma transação, com o `psql` de dentro do contêiner do banco:

   ```bash
   { echo 'begin;'; git show HEAD:supabase/gestao/01-gestao-estrutura.sql; git show HEAD:supabase/gestao/02-gestao-permissoes.sql; echo 'commit;'; } \
     | docker exec -i supabase_db_<project_id> psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f -
   ```

3. Rodar o `03` do mesmo jeito (sem `begin`/`commit`) e conferir.
4. No `supabase/config.toml` **da sua máquina**, trocar para `schemas = ["public", "graphql_public", "gestao"]`, e
   reiniciar com `supabase stop` e `supabase start`. **Não commitar essa mudança.**

## Desfazer

1. Se `gestao` já estiver em "Exposed schemas", tirar de lá primeiro.
2. Rodar o `99-gestao-rollback.sql` em uma transação. Ele lista o que existe fora de `gestao` e depende de algo de
   `gestao` (tem de voltar vazio), e só então roda `drop schema gestao cascade`. Se houver dependente de fora, ou se
   alguma tabela de `gestao` tiver linhas, a guarda aborta e nada é apagado.
3. Conferir: `select count(*) from pg_namespace where nspname = 'gestao'` devolve 0, e a fotografia do `00` continua
   idêntica.

Depois da carga de dados o `99` não é o caminho de volta: ele apagaria os dados da área.

## O que ainda não está nesta pasta

A subpasta `tests/` (testes SQL do sistema de origem reescritos para `gestao`) entra depois que os testes forem
classificados e rodados contra este schema.
