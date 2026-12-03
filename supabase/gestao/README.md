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

## Notas fiscais (04)

O `04-gestao-notas-fiscais.sql` é a primeira mudança no schema depois do baseline. Ele **não sai do gerador**: foi
escrito à mão, é aditivo e roda num banco em que `gestao` já tem dados. Tudo o que está acima neste arquivo descreve
o baseline (`00` a `03` e `99`), que continua intocado; as contagens da tabela "O que há no schema" são as do
baseline, e as de depois do `04` estão logo abaixo.

| Arquivo | O que faz | Escreve? |
|---|---|---|
| `04-gestao-notas-fiscais.sql` | Cria as tabelas, funções e gatilhos das notas de consumo (NFC-e), do vínculo de produtos e da coleta de NF-e e CT-e; troca o corpo de uma função da nota de hospedagem (D4) | sim, só em `gestao` |
| `04-gestao-notas-fiscais-verificacao.sql` | Confere tabelas, RLS, privilégios e funções depois do `04` | não (transação somente leitura, termina em `rollback`) |
| `tests/notas-fiscais.sql` | Prova o comportamento do `04` em banco de ensaio | só em ensaio; termina em `rollback` |

### O que o 04 cria

| Objeto | Baseline | Depois do 04 |
|---|---|---|
| Tabelas (todas com RLS ligado, 0 políticas) | 38 | 46 |
| Sequences | 4 | 6 |
| Constraints (PK, UNIQUE, CHECK e FK) | 307 | 422 |
| Chaves estrangeiras (todas entre tabelas de `gestao`) | 55 | 64 |
| Índices | 107 | 131 |
| Funções (`security definer`) | 48 (41) | 60 (53) |
| Funções que o `service_role` executa | 41 | 48 |
| Gatilhos | 19 | 27 |

Tabelas novas:

| Tabela | Para que serve | Acesso do `service_role` |
|---|---|---|
| `nfce_numbering` | Último número de NFC-e reservado por propriedade, ambiente e série, mais as decisões de pessoa sobre número recusado várias vezes (`retired_numbers`, `retry_grants`) | só leitura |
| `nfce_documents` | Uma linha por tentativa de emissão de NFC-e de uma conta de consumo | só leitura |
| `nfce_document_events` | Histórico imutável de `nfce_documents`, gravado por gatilho | só leitura |
| `fiscal_product_map` | Vínculo aprovado por pessoa: produto do bar/frigobar → linha do catálogo contábil | leitura, inserção e alteração |
| `fiscal_product_map_history` | Histórico imutável do vínculo, gravado por gatilho | só leitura |
| `fiscal_dfe_cursors` | Coleta da SEFAZ: cursor, bloqueio e trava de execução por fonte (`nfe`, `cte`, `nfse`) | só leitura |
| `fiscal_dfe_documents` | NF-e e CT-e recebidos, um por NSU, com o XML original cifrado. Fora da cifra, de emitente, destinatário e tomador, só CNPJ e razão social | leitura; alteração só das 6 colunas de manifestação e de busca do XML completo |
| `fiscal_dfe_runs` | Diário das execuções da coleta | só leitura |

Onde o acesso é "só leitura", a escrita acontece apenas pelas funções abaixo. Nenhuma tabela nova referencia
`public`, `auth` ou `storage`: `account_id` (conta de consumo) e `product_id` (produto) guardam ids do sistema
principal sem chave estrangeira, como o resto de `gestao`.

Funções que o servidor chama (`security definer`, `search_path` fixo em `gestao`, `EXECUTE` só para o `service_role`,
e todas recusam com `FISCAL_FORBIDDEN` quem chega com outro papel):

| Função | O que garante |
|---|---|
| `reserve_nfce_document(target_property, target_environment, target_series, request_key, snapshot, actor_name)` | Reserva o próximo número e grava o documento `submitting` na mesma transação, antes de qualquer envio. A mesma `request_key` devolve a mesma linha. No máximo uma nota viva por conta e ambiente (`NFCE_ACCOUNT_BUSY`). Reaproveita número liberado antes de avançar o contador. Quando o número soma 3 recusas depois de transmitido, a reserva para com `NFCE_NUMBER_REVIEW:<número>` e nada mais é emitido na série até uma pessoa decidir (função abaixo): nenhum número é pulado em silêncio. Recusa `NOT_SENT` (o servidor não chegou a abrir a conexão) não conta |
| `transition_nfce_document(target_property, target_document, expected_revision, next_status, changes, actor_name)` | Única porta de mudança de estado. Só vence quem traz a revisão atual (`NFCE_CHANGED`) |
| `configure_nfce_numbering(target_property, target_environment, target_series, next_number, actor_name)` | Ajusta o próximo número de uma série; só anda para a frente (`NFCE_NUMBERING_BACKWARDS`) |
| `review_nfce_number(target_property, target_environment, target_series, target_number, decision, actor_name)` | Decisão de pessoa sobre o número que parou a série com `NFCE_NUMBER_REVIEW`. `retry` libera mais 3 tentativas com o mesmo número (a recusa era do conteúdo e já foi corrigida); `retire` tira o número da fila, e ele fica sem nota (quebra de sequência a regularizar com a contabilidade: este sistema não faz inutilização). Só vale para número liberado, sem nota viva e que já atingiu o limite. A tela é Fiscal > Situação |
| `acquire_fiscal_dfe_run(target_property, target_source, trigger_name, actor_name)` | Uma execução por fonte por vez; respeita `blocked_until`; toma trava parada há mais de 10 minutos. Em `nfe` e `cte`, a execução que nunca soltou a trava bloqueia a fonte até 65 minutos depois do início dela |
| `release_fiscal_dfe_run(target_property, target_source, run_token, outcome)` | Solta a trava, fecha a execução e grava o resultado; `blocked_until` nunca encurta |
| `ingest_fiscal_dfe_batch(target_property, target_source, run_token, expected_ult_nsu, cursor_changes, payload)` | Grava o lote e move o cursor na mesma transação; só quem tem a trava grava; `ult_nsu` nunca volta; nota completa nunca volta a resumo; nota cancelada nunca volta a válida; CPF e nome de pessoa física são descartados |

Estados da NFC-e (o gatilho `nfce_document_guard` vale para qualquer escrita, inclusive a das funções):

| De | Para | Observação |
|---|---|---|
| (inserção) | `submitting` | revisão 1, sem chave de acesso |
| `submitting` | `submitting` | uma vez só: grava a chave e marca o início da transmissão |
| `submitting`, `unknown` | `unknown`, `rejected`, `issued` | `issued` exige protocolo e data |
| `issued` | `issued`, `cancelled` | `issued` → `issued` só troca o conteúdo cifrado |
| `rejected` | `rejected` | só para liberar o número, uma vez |
| `cancelled` | `cancelled` | só troca o conteúdo cifrado (completa o documento de guarda do cancelamento); data, protocolo e motivo não mudam |

O número de uma nota rejeitada só volta a ficar livre em dois casos: nada chegou a ser transmitido (o banco libera
sozinho), ou a aplicação informa `release_number` depois de a consulta de protocolo confirmar que a nota não consta
na SEFAZ. Homologação e produção têm numeração e linhas separadas (coluna `environment`). CPF do consumidor, itens,
XML assinado e `nfeProc` ficam só em `sealed_payload`, cifrados pela aplicação.

Limite do reaproveitamento: um número que já foi **transmitido, recusado e liberado 3 vezes** sai da fila e o
contador avança. Sem esse limite, uma recusa ligada ao próprio número (por exemplo, número inutilizado fora deste
sistema) faria toda emissão da série pegar o mesmo número e ser recusada de novo, sem fim. Número liberado sem
transmissão não conta. O número que sai da fila fica sem nota: é uma quebra de sequência a regularizar com a
contabilidade, porque este sistema não faz inutilização. Para achar esses números:
`select environment, series, number, count(*) from gestao.nfce_documents where number_released_at is not null and
transmission_started_at is not null group by 1, 2, 3 having count(*) >= 3`.

### Coleta da SEFAZ: espera obrigatória e dados de pessoa física

- **Falha fechada no bloqueio de 65 minutos.** A aplicação grava `blocked_until` junto com o lote e manda o mesmo
  prazo de novo ao soltar a trava (`release_fiscal_dfe_run` só aumenta o valor). Se nem a trava for solta (execução
  interrompida, banco fora do ar), `acquire_fiscal_dfe_run` cuida do resto para `nfe` e `cte`: ao encontrar a trava
  parada há mais de 10 minutos, marca a execução como `abandoned`, registra o início dela como última checagem
  (`last_status = 'failed'`, `last_status_code = 'ABANDONED'`) e bloqueia a fonte até 65 minutos depois desse
  início. Na dúvida, a SEFAZ não é consultada. Para `nfse` (portal nacional) a trava parada só é tomada.
  Do lado da aplicação, a execução em que a gravação do bloqueio falhou termina em erro e o próprio processo
  guarda o prazo na memória: até ele vencer, esse processo não pede a trava nem consulta. Essa memória não passa de
  um processo para outro; quem segura os outros é o banco, pelas duas regras acima.
- **Só empresa fica em claro.** Em `fiscal_dfe_documents`, as colunas `issuer_*`, `recipient_*` e `taker_*` guardam
  apenas CNPJ (14 dígitos) e a razão social que veio junto dele. CPF e nome de pessoa física não são gravados, nem
  mascarados: continuam dentro do XML cifrado, aberto na hora quando alguém pede a nota. A regra está em três
  lugares: o leitor da aplicação não envia, `ingest_fiscal_dfe_batch` descarta o que chegar, e as constraints da
  tabela recusam CPF e nome sem CNPJ. Nota de pessoa física aparece na lista sem nome de fornecedor.

### D4: nota de hospedagem sem o consumo

A única mudança em objeto do baseline é o corpo de `gestao.audit_reservation_invoice` (o gatilho
`reservation_invoice_guard` e os privilégios ficam como estavam):

- ao reabrir uma nota cancelada (`cancelled` → `draft`) o `scope` **não** é mais forçado para `'total'`: vale o que a
  aplicação gravar. Número novo de DPS e `number` nulo continuam;
- depois de enviada (`submitting`, `unknown`, `issued`) o `scope` passa a ser imutável, como o valor e o hash.

O banco **não escolhe** o `scope`: aceita os dois valores que a coluna já permitia, `'total'` (nota com o consumo
dentro) e `'lodging_only'` (consumo em NFC-e), tanto em nota nova quanto em nota reaberta. Quem decide caso a caso é
a regra única de "onde o consumo sai" da aplicação: enquanto a NFC-e não está ligada em produção a nota de
hospedagem continua `'total'`, como antes; com ela ligada, a nota nova é `'lodging_only'`. A coluna, a constraint
`reservation_invoices_scope_check` e o valor padrão (`'total'`) ficam como estão no baseline.

Nenhuma nota existente é lida ou alterada. A guarda de md5 do `02` só roda na aplicação original do baseline; trocar
uma função de `gestao` numa migration nova é permitido. O `04` só faz a troca se a função atual for exatamente a do
baseline (senão aborta com `GESTAO_04_FUNCAO_INESPERADA`).

### Como aplicar o 04

1. Extrair os dois arquivos do git para uma pasta fora do repositório e conferir o SHA-256 (mesma regra de "Fim de
   linha" acima). Nunca aplicar a cópia de trabalho de um clone do Windows.

   | Arquivo | SHA-256 (conteúdo com LF) |
   |---|---|
   | `04-gestao-notas-fiscais.sql` | `5caaff1d5747602f734321c6575dd7252d68fc8c9c7fb74fe177a02cc358f246` |
   | `04-gestao-notas-fiscais-verificacao.sql` | `f45f0ff591d32ac5499883b0ed7550ec41ea6c36e8ffe384f0d62caae939cba5` |
   | `tests/notas-fiscais.sql` | `7dc2e6710c38ceca749d3b1afc5a93053844600d315e24c7388a598cc92274e5` |

2. Aplicar o `04-gestao-notas-fiscais.sql` **como está**: ele já abre e fecha a própria transação (`begin; ... commit;`).
   A migration entra **antes** do código que a usa: enquanto ela não está aplicada, as telas novas mostram a nota de
   consumo como "Indisponível" em vez de quebrar.
3. Rodar o `04-gestao-notas-fiscais-verificacao.sql`. Toda linha com `ok = false` é motivo para parar. As linhas 43 a
   45 são só registro.
4. Conferir que nada fora de `gestao` mudou, com as mesmas fotografias usadas no baseline (elas deixam `gestao` de
   fora de propósito, então têm de sair idênticas às de antes).

Guardas dentro do arquivo (uma guarda que aborta é motivo para parar e entender, nunca para contornar):

- `GESTAO_BANCO_ERRADO (04)`: as mesmas sentinelas do `01` e do `02`.
- `GESTAO_04_SEM_BASELINE`: o schema `gestao` não está aplicado.
- `GESTAO_04_JA_APLICADA`: alguma tabela do `04` já existe. O arquivo não é idempotente de propósito.
- `GESTAO_04_PAPEL_ERRADO`: a sessão não está como `postgres`, o dono de tudo em `gestao`.
- `GESTAO_04_FUNCAO_INESPERADA`: `audit_reservation_invoice` não é a do baseline.
- `GESTAO_04_FIM_DE_LINHA`: alguma função entrou com fim de linha do Windows; a transação inteira é desfeita.
- `lock_timeout` de 10 segundos: se uma trava não sair nesse tempo, a migration desiste em vez de segurar o banco.

Efeitos esperados: a Data API recarrega o cache de schema quando a transação confirma (como em qualquer comando de
estrutura), e as novas tabelas e funções passam a existir para o `service_role`. O `04` não muda "Exposed schemas".

### O 03 depois do 04

O `03-gestao-verificacao.sql` espera só o baseline. Depois do `04` ele passa a acusar `ok = false` nas contagens
(linhas 1, 2, 4, 5, 6, 7, 8, 22, 23, 27 e 28), no md5 das funções (linha 29), na matriz de privilégios (linha 33) e
no md5 dos comentários (linha 35). Isso é esperado: a conferência válida passa a ser a do
`04-gestao-notas-fiscais-verificacao.sql`, que repete as provas de segurança do `03` (nada para `anon`,
`authenticated` e `PUBLIC`; dono; `search_path`; chaves estrangeiras só dentro de `gestao`) já com os totais novos.
Não rodar `01` e `02` de novo, e não usar o `99` (ele apagaria os dados da área).

### Antes da primeira nota de consumo de verdade

O banco não liga nada sozinho: a nota de consumo de verdade depende de variáveis do servidor, e duas delas são
decisões da contabilidade que o sistema se recusa a adivinhar. Com `FISCAL_NFCE_ENVIRONMENT=production`, a emissão fica
parada (e a tela Fiscal > Situação diz o que falta) enquanto não existirem:

| Variável | O que é |
|---|---|
| `FISCAL_NFCE_START_DATE` | Dia (`AAAA-MM-DD`) em que a nota de consumo começa a valer. Conta paga antes desse dia não ganha nota de consumo: continua saindo na nota de hospedagem. Depois da primeira nota de verdade, não mudar |
| `FISCAL_NFCE_SERVICE_FEE_MODE` | Como a taxa de serviço do bar sai na nota: `excluded` (fora da nota) ou `voutro` (dentro, em outras despesas). Sem padrão em produção |

Além disso, a primeira nota de verdade só sai se já existir, guardada neste banco, uma nota de teste aceita pela SEFAZ
com a mesma versão de QR Code (`FISCAL_NFCE_QR_VERSION`): emite-se antes com `FISCAL_NFCE_ENVIRONMENT=homologation`.
Se a SEFAZ recusar três vezes o mesmo número, a série para e a decisão (tentar de novo ou pular o número) é tomada em
Fiscal > Situação, por `review_nfce_number`.

### Desfazer o 04

Não há arquivo de desfazer. Enquanto as tabelas novas estiverem vazias, desfazer é apagar as 8 tabelas, as 12
funções novas e recriar `audit_reservation_invoice` com o corpo do `01`, numa transação, com as mesmas guardas.
Depois da primeira nota de consumo emitida, **não se desfaz**: `nfce_documents` passa a ser o registro fiscal das
notas autorizadas e do número já usado na SEFAZ. Para tirar a função do ar, desliga-se a chave de ambiente da
emissão; o banco fica como está.

### Teste do 04

`tests/notas-fiscais.sql` segue as mesmas regras dos outros testes (seção "Testes"): só em banco de ensaio local, com
`gestao` sem dados, `psql -v ON_ERROR_STOP=1`, e termina em `rollback`. Ele consome as sequences novas e o contador
da DPS. Prova privilégios e RLS, numeração (ajuste só para a frente, reserva idempotente, uma nota viva por conta,
reaproveitamento de número liberado, o limite de 3 recusas transmitidas que para a série e a decisão de pessoa de tentar de novo ou pular o número), a máquina de estados e o histórico
imutável, o vínculo de produtos, a coleta (trava, bloqueio, NSU que nunca volta, completa vence resumo, cancelada não
volta, CPF e nome de pessoa física fora das colunas, execução abandonada que bloqueia `nfe`/`cte` e não bloqueia
`nfse`) e a mudança D4 (nota nova sem `scope` nasce `'total'`; `'total'` e `'lodging_only'` são aceitos em nota nova,
em rascunho e na reabertura; depois do envio o `scope` não muda). Os 5 testes gerados do baseline continuam passando
depois do `04`.

## Ajuste 05

O `04` foi revisado depois de já ter sido aplicado em homologação e em produção, e não pode ser reaplicado (para em
`GESTAO_04_JA_APLICADA`). O `05-gestao-notas-fiscais-ajuste.sql` leva um banco que recebeu a **primeira versão** do
`04` ao estado do `04` revisado. Também foi escrito à mão, e roda com dados nas tabelas: não altera e não apaga
nenhuma linha. A única leitura de linha é a conferência da constraint nova, que percorre uma vez as linhas de
`nfce_numbering` (uma por série); nenhuma outra tabela é lida.

**Quando aplicar:** só em banco que recebeu o `04` antes de 29/11/2026 às 18:28 (a versão do commit `4915cdd`; a
revisão é o commit `da08485`). Banco novo aplica o `04` revisado e **não precisa** do `05`; aplicado nele, o `05` não
muda nada. Na dúvida, rode a verificação do `05`: se ela passa inteira, o banco já está no estado revisado; num banco
com a primeira versão do `04` ela acusa `ok = false` nas colunas, na constraint e nas funções.

| Arquivo | O que faz | Escreve? |
|---|---|---|
| `05-gestao-notas-fiscais-ajuste.sql` | Acrescenta 2 colunas e 1 constraint em `nfce_numbering`, troca o corpo de 3 funções e cria `review_nfce_number` | sim, só em `gestao`, e só estrutura |
| `05-gestao-notas-fiscais-ajuste-verificacao.sql` | Confere o que o `05` muda | não (transação somente leitura, termina em `rollback`) |

O que o `05` faz, numa transação só:

1. **Colunas.** `nfce_numbering.retired_numbers` (`bigint[]`) e `nfce_numbering.retry_grants` (`jsonb`), as duas
   `not null default '{}'`. O valor padrão é constante: o Postgres não reescreve a tabela, e as linhas que já existem
   passam a mostrar `'{}'` sem serem regravadas.
2. **Constraint.** `nfce_numbering_retry_grants_check` (`retry_grants` é um objeto json), só se ainda não existir. Ao
   criá-la, o Postgres confere as linhas que já existem em `nfce_numbering` (uma leitura da tabela, sem gravar nada).
3. **Funções trocadas** (mesmo nome, parâmetros, retorno, dono, `security definer` e `search_path`; o corpo é o do
   `04` revisado, byte a byte): `guard_nfce_document` e `transition_nfce_document` (nota já cancelada aceita completar
   o conteúdo cifrado) e `reserve_nfce_document` (número recusado 3 vezes para a série com `NFCE_NUMBER_REVIEW`).
4. **Função nova.** `review_nfce_number`, com `EXECUTE` só para o `service_role`.
5. **Privilégios.** Repete os `revoke`/`grant` do `04` para essas 4 funções. Nenhum privilégio de tabela muda: o
   `service_role` continua só com leitura em `nfce_numbering`.
6. **Conferência final.** Se as colunas, a constraint ou o texto das 4 funções não ficarem como no `04` revisado, a
   transação inteira é desfeita.

É idempotente: pode rodar de novo sem erro e sem efeito. O que sobra de diferença para um banco novo fica nas 2
colunas, e são só duas coisas: a posição (aqui elas ficam no fim de `nfce_numbering`) e a marca interna do Postgres de
que o valor padrão vale para as linhas que já existiam (`pg_attribute.atthasmissing`), que é o que dispensa regravar
as linhas. Nada depende disso: funções e aplicação usam as colunas pelo nome, e as linhas antigas leem `'{}'` nas duas.

**O que muda para quem já tem notas.** Pela primeira versão do `04`, um número transmitido, recusado e liberado 3
vezes era pulado em silêncio. Depois do `05` esse número volta a ser o próximo da fila e **a série para** com
`NFCE_NUMBER_REVIEW` até uma pessoa decidir em Fiscal > Situação (tentar de novo ou pular). A linha 38 da verificação
do `05` lista as séries nessa situação; vazia quer dizer que nenhuma série para.

**Entre aplicar o `05` e publicar o código novo.** A parada vale a partir do momento em que o `05` confirma, também
para o código antigo. O código publicado antes da revisão não conhece `NFCE_NUMBER_REVIEW`: numa série listada na
linha 38, toda emissão passa a falhar com o aviso genérico de que não foi possível concluir, sem tela para decidir.
Nada é emitido nem gravado errado, mas a série só volta a emitir depois de publicar o código novo e de uma pessoa
decidir em Fiscal > Situação. As outras séries seguem emitindo normalmente. Por isso a linha 38 é lida **antes** de
aplicar (passo 2 abaixo).

### Como aplicar o 05

1. Extrair os dois arquivos do git para uma pasta fora do repositório e conferir o SHA-256 (mesma regra de "Fim de
   linha" acima).

   | Arquivo | SHA-256 (conteúdo com LF) |
   |---|---|
   | `05-gestao-notas-fiscais-ajuste.sql` | `234c75cfd5fbcc223837672ab4a1158731dfeb2cef694d16ea9f8fd7cf68132d` |
   | `05-gestao-notas-fiscais-ajuste-verificacao.sql` | `41cadb4b979bd27f45064cb3bb4578c0f69c1ebe61978b9e8f9f63f16cdc9ca8` |

2. **Antes de aplicar**, rodar o `05-gestao-notas-fiscais-ajuste-verificacao.sql` (ele é somente leitura e roda em
   banco ainda sem o `05`; nessa hora as linhas das colunas, da constraint e das funções vêm com `ok = false`, e é o
   esperado). Guardar a linha 36 (quantidade de linhas) e ler a linha 38:
   - **vazia**: nenhuma série para, e o intervalo até publicar o código novo não muda nada para o código antigo;
   - **lista alguma série** (`ambiente/série/número`): aplicar o `05` e publicar o código novo em seguida, sem
     intervalo, sabendo que aquela série fica parada até uma pessoa decidir em Fiscal > Situação. Série de
     `homologation` só segura nota de teste; série de `production` segura a emissão de verdade.
3. Aplicar o `05-gestao-notas-fiscais-ajuste.sql` **como está** (ele abre e fecha a própria transação), **antes** de
   publicar o código que usa `review_nfce_number`.
4. Rodar de novo o `05-gestao-notas-fiscais-ajuste-verificacao.sql` e, em seguida, o
   `04-gestao-notas-fiscais-verificacao.sql` (a versão revisada). Toda linha com `ok = false` é motivo para parar. No
   `05`, as linhas 36 a 38 são só registro; a 36 (quantidade de linhas) tem de bater com a do passo 2.

Guardas dentro do arquivo: `GESTAO_BANCO_ERRADO (05)` (as mesmas sentinelas do `04`), `GESTAO_05_FORA_DE_TRANSACAO`,
`GESTAO_05_SEM_04` (as 8 tabelas do `04` não existem), `GESTAO_05_PAPEL_ERRADO` (a sessão não está como `postgres`),
`GESTAO_05_FUNCAO_INESPERADA` (alguma das 3 funções não é a da primeira versão nem a revisada),
`GESTAO_05_FIM_DE_LINHA`, `GESTAO_05_FUNCOES_DIFERENTES` e `GESTAO_05_ESTRUTURA_DIFERENTE` (conferência final), e
`lock_timeout` de 10 segundos (os `alter table` pedem uma trava exclusiva curta em `nfce_numbering`; se uma emissão
estiver segurando a tabela, o ajuste desiste e pode ser repetido). Como em qualquer comando de estrutura, a Data API
recarrega o cache de schema quando a transação confirma.

## Consumo com produtos (06)

Arquivos escritos à mão (03/12/2026): `06-gestao-consumo-produtos.sql`, `06-gestao-consumo-produtos-verificacao.sql`
(somente leitura), `06-gestao-consumo-produtos-rollback.sql` e o teste `tests/consumo-produtos.sql`.

O 06 troca só o corpo de `gestao.save_manual_consumption` (mesma assinatura, dono, `security definer`,
`search_path` e grants; só o `service_role` executa). O consumo lançado à mão na reserva passa a gravar os produtos
do cardápio (frigobar e bar da piscina) em `stay_charges.local_items`, conferidos no banco (ids `minibar:<uuid>` /
`pool_bar:<uuid>`, categoria igual ao prefixo, quantidade inteira, total que divide pela quantidade, soma igual ao
valor, sem taxa de serviço). Com isso o consumo à mão pode sair na nota de consumo. Editar ou excluir um consumo com
nota de consumo viva (enviando, sem resposta ou emitida) para com `CONSUMPTION_NOTE_LIVE`. Sem `items`, a função
grava como antes: o código antigo continua funcionando com o banco novo. Não cria nem altera tabela, nem toca linha.

**Ordem: aplicar o 06 ANTES de publicar o código.** O código novo manda os produtos; o banco sem o 06 os ignoraria. Por
isso o servidor confere depois de gravar e, se os produtos não ficaram gravados, mostra
`MIGRATION_REQUIRED_PRODUCTS` ("o banco ainda não recebeu a atualização").

Como aplicar (conteúdo do git, fim de linha LF, como os outros):

```
git show HEAD:supabase/gestao/06-gestao-consumo-produtos.sql | <psql do banco> -v ON_ERROR_STOP=1 -f -
git show HEAD:supabase/gestao/06-gestao-consumo-produtos-verificacao.sql | <psql do banco> -f -
```

No SQL Editor do Supabase: colar o arquivo inteiro e rodar; depois colar a verificação. Todas as linhas da verificação
têm de vir com `ok = true`. Depois do 06, a linha 11 do `04-gestao-notas-fiscais-verificacao.sql` (md5 dos corpos das
funções) deixa de bater **de propósito** (o corpo desta função mudou); o rollback do 06 a faz bater de novo.

Ensaiado em banco local descartável (imagem do Postgres do Supabase 17.6): 01+02, 04, 06, verificação (8/8 ok),
`tests/consumo-produtos.sql` (todos os casos passaram, termina em `ROLLBACK`), rollback (linha 11 do 04 volta a bater)
e reaplicação.

SHA-256 (conteúdo do git):

| Arquivo | SHA-256 |
|---|---|
| `06-gestao-consumo-produtos.sql` | `b552ca6be85105706549d1291e945b0589eb22101a19c2c156bf451cf6d54636` |
| `06-gestao-consumo-produtos-verificacao.sql` | `7fb6e19de7c6fc2fc1864a114df4ebde9ea0f82ba46df27af8a6e058bba737eb` |
| `06-gestao-consumo-produtos-rollback.sql` | `36f29c67dcb032f87fb77dd693d677565a5f8280949e91576a6476b3cf0087b0` |
| `tests/consumo-produtos.sql` | `02df091e41d99ee9286d9f5feda00690869f05797cf2e3fff930634ec4e9e759` |

## Cadastro de clientes (07)

`07-gestao-clientes.sql` cria o cadastro de clientes: `gestao.clients` (nome, CPF ou CNPJ, passaporte, telefone,
e-mail), `gestao.client_history` (histórico imutável, por gatilho), `gestao.client_reservations` (titular, acompanhante
ou quem recebeu a nota, por reserva) e `gestao.client_notes` (nota emitida para o cliente, imutável), com as funções
`gestao.save_client`, `gestao.sync_stays_clients` e `gestao.link_client_note`. RLS ligado e nenhuma política;
`service_role` só lê as tabelas e executa as 3 funções; nada para `PUBLIC`, `anon` e `authenticated`. Não altera tabela,
função nem linha que já exista: as tabelas das notas e `stay_charges` só são lidas por `link_client_note`.

Regras que o banco garante:

- o mesmo CPF, CNPJ ou passaporte nunca vira dois clientes; editar pede a revisão lida (`CLIENT_CHANGED`);
- a Stays só preenche campo vazio (nunca troca nome nem valor que alguém corrigiu);
- uma nota só é vinculada a um cliente que tenha o CPF/CNPJ de quem recebeu a nota (o servidor lê esse documento do
  conteúdo cifrado da própria nota; `CLIENT_DOCUMENT_MISMATCH`), e só com a referência da reserva da nota
  (`NOTE_REFERENCE_UNKNOWN`). O vínculo não muda depois.

**Ordem:** o código funciona antes do 07 (a tela de clientes avisa "aguardando atualização do banco" e a emissão de
notas segue igual, sem gravar o vínculo). Pode aplicar antes ou depois de publicar; o 04 tem de estar aplicado.

Como aplicar (conteúdo do git, fim de linha LF, como os outros):

```
git show HEAD:supabase/gestao/07-gestao-clientes.sql | <psql do banco> -v ON_ERROR_STOP=1 -f -
git show HEAD:supabase/gestao/07-gestao-clientes-verificacao.sql | <psql do banco> -f -
```

No SQL Editor do Supabase: colar o arquivo inteiro e rodar; depois colar a verificação. As linhas da verificação têm de
vir com `ok = true`, exceto as marcadas "(so registrar)", que só mostram um valor. Desfazer (só enquanto não houver
cliente cadastrado): `07-gestao-clientes-rollback.sql`.

Ensaiado em banco local descartável (imagem do Postgres do Supabase 17.6): 01+02, 04, 06, 07, verificação,
`tests/clientes.sql` (todos os casos passaram, termina em `ROLLBACK`), rollback e reaplicação.

SHA-256 (conteúdo do git):

| Arquivo | SHA-256 |
|---|---|
| `07-gestao-clientes.sql` | `2a764d433a88e5b74618a92e5a43ab517ed75737d46daa5d8d9d25212a99c84a` |
| `07-gestao-clientes-verificacao.sql` | `849236f18ffd11e561ba7f571c20b96bd1a081a22e5583a0db399aef4bb944c9` |
| `07-gestao-clientes-rollback.sql` | `6681d8127fb50706a018b9402b50e8e5cf4e56a09ce3b92455badb587639c66c` |
| `tests/clientes.sql` | `11c3d508acf5fe307795ccf504f48d8c48c86f178d3763999739b30f28ceb633` |
