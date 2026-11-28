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

Uma exceção, de propósito: os 4 tipos (enums) ficam com o `USAGE` padrão que o Postgres dá a `PUBLIC` em todo tipo
novo, igual ao sistema de origem. Isso não abre nada: sem `USAGE` no schema ninguém alcança o tipo, e esse privilégio só
serve para criar objetos que usem o tipo. O `03` confere que os enums não têm nenhum privilégio além desse padrão.

O dono do schema e de todos os objetos é o papel `postgres`, como na origem. Os arquivos não trocam dono de nada:
o dono é quem executa o `01`. Por isso o `00` confere o papel da sessão, o `01` recusa outro papel e o `03` confere o
dono de cada objeto. Se o papel vier diferente, pare: não corrija com `set role` nem com `alter ... owner to`.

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
| 4 | `03-gestao-verificacao.sql` | Confere contagens, donos, privilégios e tira a fotografia de "depois" | não |
| desfazer | `99-gestao-rollback.sql` | Confere que nada de fora depende de `gestao` e apaga o schema | sim, só em `gestao` |

"Só em `gestao`" vale para o que fica gravado no banco. Há um efeito fora que não é escrita: num projeto Supabase,
todo comando de estrutura confirmado dispara os gatilhos de evento da plataforma, que mandam a Data API (PostgREST)
recarregar o cache de schema. Ou seja: quando a transação do `01` e do `02` confirma, e quando o `99` confirma, a API
do sistema hospedeiro recarrega o cache. Isso é normal (acontece em qualquer migration), mas tem de estar previsto na
janela, e o tempo de recarga deve ser medido antes em homologação. O `00` e o `03` registram os gatilhos de evento
existentes (a fotografia não os enxerga).

### Guardas que já vêm dentro dos arquivos

O `01`, o `02` e o `99` se protegem sozinhos; não é preciso colar nada antes deles. O primeiro bloco de cada um:

- **Banco certo.** Aborta com `GESTAO_BANCO_ERRADO` se o banco tiver a tabela-sentinela do sistema de origem
  (`ota_settlement_batches` fora de `gestao`) ou se não tiver as do sistema hospedeiro (`profiles` e `room_bills`).
  Num banco hospedeiro de estrutura antiga, sem `room_bills` (homologação), essa última conferência só é dispensada
  com `set local gestao.guarda_sem_room_bills = 'sim';` escrito na mesma transação, logo depois do `begin;`.
- **Transação.** O `01` aborta com `GESTAO_01_FORA_DE_TRANSACAO` se não houver transação aberta, e o `02` aborta com
  `GESTAO_02_FORA_DA_TRANSACAO_DO_01` se não estiver na mesma transação do `01`.
- **Papel.** O `01` aborta com `GESTAO_01_PAPEL_ERRADO` se a sessão não estiver como `postgres`.
- **Criação.** É o próprio bloco de guarda do `01` que roda `create schema gestao`, sem `if not exists`. Se a guarda
  abortar, o schema não existe e todos os comandos seguintes falham por falta dele, mesmo num cliente que não para no
  primeiro erro. Se o schema já existir, falha de propósito e nada é criado.
- **Texto das funções.** O último bloco do `02` aborta a transação inteira (`GESTAO_02_FIM_DE_LINHA` ou
  `GESTAO_02_FUNCOES_DIFERENTES`) se o texto das 48 funções não entrou no banco byte a byte.
- **Desfazer.** No `99`, a guarda e o `drop schema gestao cascade` são um único comando: se a guarda aborta, o
  apagamento não tem como rodar depois.

Uma guarda que aborta é motivo para parar e entender, nunca para contornar.

### Regras de aplicação

1. Extrair os arquivos do git para uma pasta fora do repositório e conferir o SHA-256 (ver "Fim de linha" abaixo).
   Nunca aplicar a cópia de trabalho do clone.
2. Rodar o `00`. Toda linha com `ok = false` é motivo para parar. Guardar a fotografia. Olhar primeiro a linha 14
   (papel da sessão).
3. Rodar o `01` e o `02` **na mesma transação**, sem mudar nada no conteúdo deles:

   ```sql
   begin;
   -- conteúdo do 01-gestao-estrutura.sql
   -- conteúdo do 02-gestao-permissoes.sql
   commit;
   ```

   Use um cliente que pare no primeiro erro (no `psql`, `-v ON_ERROR_STOP=1`). As guardas não dependem disso, mas a
   saída fica legível.
4. Rodar o `03`. Toda linha com `ok = false` é motivo para parar e desfazer com o `99`. Olhar primeiro as linhas 31 e
   32 (dono). A fotografia tem de sair idêntica à do `00` (os objetos de `gestao` ficam fora dela de propósito).
5. Só depois disso `gestao` pode ser acrescentado a "Exposed schemas" da Data API, pelo painel, mudando só esse campo.

O `01` e o `02` não copiam dados. A cópia dos dados é outro passo, com ferramenta própria, fora deste repositório.

### Fim de linha: aplicar o conteúdo que está no git

Os arquivos são gravados com fim de linha LF. Num clone do Windows com `core.autocrlf` ligado, a cópia de trabalho
vem com CRLF, e o texto das funções entraria no banco diferente do original. Por isso o procedimento é fixo:

```bash
# para uma pasta FORA do repositório; repetir para cada arquivo e comparar com a tabela abaixo
git show <commit>:supabase/gestao/01-gestao-estrutura.sql > /caminho/fora/01-gestao-estrutura.sql
sha256sum /caminho/fora/01-gestao-estrutura.sql
```

Se mesmo assim um arquivo com CRLF for aplicado, o último bloco do `02` aborta a transação e nada é criado.

| Arquivo | SHA-256 (conteúdo com LF) |
|---|---|
| `00-preflight-somente-leitura.sql` | `ec6689459acbb5d47a3624b603f947de9a3cd92c3503a6e97b1d3b59ed1c84f4` |
| `01-gestao-estrutura.sql` | `97c281188823414c750c5301d5a82731f403cc174ab3de1ef76c486c6ccd5461` |
| `02-gestao-permissoes.sql` | `74dbcdc96ebba97efafda44335133080b3e360b472e3d5b647ae801bd7d822af` |
| `03-gestao-verificacao.sql` | `7cba423b4525196daac2b4a4c05d373c5748b4151acf8496a6d7061a0e1b5da1` |
| `99-gestao-rollback.sql` | `76f3d3d237d32063f6485b3564471e0e07fdf331b155276f11bd7b54580f5eef` |

## Ambiente local

O ambiente local do projeto não inclui `gestao` por padrão. Para ter a área no Supabase local:

1. Subir o Supabase local com os schemas padrão (`supabase start`) e com a estrutura do projeto já aplicada (as
   guardas exigem as tabelas `profiles` e `room_bills` do sistema hospedeiro). Não ponha `gestao` na lista antes de o
   schema existir: a API local subiria apontando para um schema inexistente.
2. Aplicar o `01` e o `02` em uma transação, com o `psql` de dentro do contêiner do banco. As guardas já estão
   dentro dos arquivos:

   ```bash
   { echo 'begin;'; git show HEAD:supabase/gestao/01-gestao-estrutura.sql; git show HEAD:supabase/gestao/02-gestao-permissoes.sql; echo 'commit;'; } \
     | docker exec -i supabase_db_<project_id> psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f -
   ```

3. Rodar o `03` do mesmo jeito (sem `begin`/`commit`) e conferir.
4. No `supabase/config.toml` **da sua máquina**, trocar para `schemas = ["public", "graphql_public", "gestao"]`, e
   reiniciar com `supabase stop` e `supabase start`. **Não commitar essa mudança.**

## Desfazer

1. Se `gestao` já estiver em "Exposed schemas", tirar de lá primeiro.
2. Rodar o `99-gestao-rollback.sql`, de preferência em uma transação (`begin; ... commit;`). Ele lista o que existe
   fora de `gestao` e depende de algo de `gestao` (tem de voltar vazio) e depois roda um único bloco, que confere o
   banco certo, os dependentes de fora e se alguma tabela de `gestao` tem linhas e, só se tudo passar, executa
   `drop schema gestao cascade`. Guarda e apagamento são o mesmo comando: se a guarda aborta, nada é apagado, com ou
   sem transação e em qualquer cliente.
3. Conferir: `select count(*) from pg_namespace where nspname = 'gestao'` devolve 0, e a fotografia do `00` continua
   idêntica.

Depois da carga de dados o `99` não é o caminho de volta: ele apagaria os dados da área.

## Testes (`tests/`)

A subpasta `tests/` tem 5 dos 19 arquivos de teste SQL do sistema de origem, reescritos para `gestao` pela mesma
regra dos outros arquivos: troca do schema e retirada das linhas `\ir` do `psql`, que reaplicavam migrations que não
existem aqui. Também são gerados por script: não edite à mão.

| Arquivo | O que prova |
|---|---|
| `atomic-reservation-receipt-and-consumption-link.sql` | Recebimento de reserva atômico e idempotente; vínculo com consumo importado sem duplicar |
| `consumption-account-import.sql` | Importação de conta de consumo: idempotência, conflito de versão, ajuste local preservado |
| `fiscal-adn-readonly-archive.sql` | Acervo do ADN: privilégios fechados, RLS ligado, cursor e ordem de NSU |
| `reservation-invoices.sql` | Notas da reserva: privilégios fechados, RLS ligado, transições de estado, imutabilidade e numeração |
| `reservation-payment-method.sql` | Forma de pagamento: valores aceitos, valor inválido recusado, RLS ligado |

Os outros 14 ficaram de fora porque não rodam sobre o estado final do schema, nem no sistema de origem: 6 são pares
"setup + assertions" que criam tabelas mínimas com os mesmos nomes das reais (só servem em banco vazio), e 8 testam um
ponto anterior da história do banco (reaplicavam migrations antigas dentro da transação).

### Como rodar

Só em banco de ensaio local (descartável), com o `01` e o `02` aplicados e `gestao` **sem dados**. Cada arquivo abre `begin`,
usa só dados sintéticos e termina em `rollback`. Como nos outros arquivos, use o conteúdo que está no git:

```bash
git show HEAD:supabase/gestao/tests/reservation-invoices.sql \
  | docker exec -i supabase_db_<project_id> psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f -
```

A opção `-v ON_ERROR_STOP=1` é **obrigatória**. Passou quando as três coisas são verdade: o código de saída é 0, a
saída não tem nenhuma linha com `ERROR` e a última linha da saída é `ROLLBACK`. Sem `ON_ERROR_STOP=1` o `psql` segue
depois de um erro, chega ao `rollback` e sai com 0: um teste que FALHOU pareceria ter passado.

**Nunca rode em banco de produção nem de homologação, nem em qualquer banco depois da carga de dados.** O `rollback`
desfaz as linhas, mas não devolve as sequences: o `reservation-invoices.sql` consome números de
`reservation_invoices_dps_number_seq` (o contador da DPS) e de `reservation_invoice_events_id_seq`, e o
`atomic-reservation-receipt-and-consumption-link.sql` consome `financial_receipt_code_seq`. Cada arquivo começa com
uma guarda que aborta com `GESTAO_TESTE_BANCO_COM_DADOS` se `gestao.properties` tiver alguma linha. **A guarda só
recusa banco com dados: ela não distingue um banco de ensaio de um banco de produção ou de homologação em que
`gestao` acabou de ser criado e ainda está vazio.** Nesse caso os testes rodariam e adiantariam os três contadores.
Se os testes rodaram num banco que ainda vai receber dados, recrie o schema antes da carga (`99`, depois `01` e
`02`): as sequences voltam ao início.

Nenhum teste concede nada a `anon` ou `authenticated`.
