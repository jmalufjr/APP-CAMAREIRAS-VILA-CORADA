@AGENTS.md

# Camareiras Vila Corada — Resumo do projeto

> Registro objetivo do que foi construído e das decisões tomadas, escrito
> como se fosse o planejamento de fases que teria sido feito antes de
> começar. Serve para retomar o contexto do zero caso a conversa com o
> Claude seja perdida. Requisitos completos e changelog detalhado ficam em
> `PRD_Camareiras_parte01.md` — este arquivo é o mapa rápido de "o que existe
> e onde".

## O que é

Web app de gestão do serviço de camareiras da pousada Vila Corada:
planejamento diário de arrumação/preparação/troca de quartos, checklists,
ocorrências de manutenção, layout e hóspedes das mesas do café da manhã,
chegadas/saídas do dia e comissão da equipe. Uma segunda parte do projeto
adicionou um módulo completo de manutenção corretiva (ocorrências,
funcionário de manutenção) e preventiva (categorias/itens recorrentes,
checklists) — **já mesclada em `main` e implantada em produção** (branch
`feature/manutencao` integrada via PR #1). Ver seção "Parte 02 do projeto"
abaixo e `PRD_Camareiras_parte02.md`. Uma terceira leva de iterações (ver
seção 10) reorganizou a tela "Listas" em submenu, adicionou ordenação de
itens de checklist/manutenção preventiva e datas iniciais configuráveis
para o cronograma de manutenção preventiva. Uma quarta leva (seção 11)
adicionou controle de consumo de frigobar e do bar da piscina por quarto,
com conta compartilhada entre os dois (fechar/reabrir/pagar) e cards
equivalentes no histórico e no "Resumo executivo". Uma quinta leva (seção 12)
substituiu o lançamento direto de consumo do bar da piscina por um sistema
de comandas (pedidos por quarto, numerados, editáveis/canceláveis) e passou
o fechamento/reabertura/pagamento da conta do quarto do admin para a
camareira — o admin passou a só visualizar. Uma sexta leva (seção 13)
adicionou o envio automático por e-mail (Resend) do recibo em PDF de uma
conta de quarto ao ser paga, com reenvio manual pelo admin em caso de
falha, e uma tela de pagamento por PIX (QR code estático) acionada pela
camareira quando a conta está fechada. Uma sétima leva (seção 14)
acrescentou o formato de mesa "Quadrada" ao layout do café. Em
15/09/2026 o app entrou em uso real ("Parte 08", seção 15): os dados de
teste foram zerados do banco de produção, o lançamento de quantidade de
frigobar pela camareira passou a usar o mesmo seletor +/- já usado nas
comandas de bar, e o ambiente de desenvolvimento local passou a rodar num
Supabase isolado via Docker em vez de compartilhar o banco de produção.
Em seguida vieram: checklists "Saída com Chegada"/"Somente Saída"/"Somente
Chegada" e configuração diária de mesas (Parte 09); serviços atrasados
não somem mais da tela da camareira, cancelamento e um log de 7 dias no
Resumo Executivo (Parte 10); a primeira fase da integração com a API de
reservas da Stays, sincronizando o Planejamento Diário (Parte 11,
`PRD_regrasdenegocio.md`); a renomeação "Quarto" → "Suíte" em todo o app e
a alocação de suítes por mesa no layout do café, com tonalidade mais clara
para mesas ocupadas (Parte 12); a extensão da sincronização com a Stays
para Chegadas & Saídas (com busca do nome do hóspede) e Mesas do Café (com
o algoritmo de distribuição por proximidade da vista do mar) — Parte 13; a
automação por Vercel Cron (sincronização automática diária, sem
sobrescrever edições do admin), a transformação dos três botões manuais em
sincronização **forçada** (ignora as edições do admin de propósito) e a
tela dos 4 campos de contagem por tamanho de mesa (Parte 14); e, por fim,
duas tabelas "lápide" que permitem ao admin apagar uma tarefa do
Planejamento Diário ("Sem trabalho") ou uma alocação de suíte numa mesa,
sem que isso seja desfeito pela próxima sincronização automática (Parte
15); e a troca dos 4 campos de contagem de mesas — e também do próprio "Total
de mesas" — de "sincronizados"/"seletor manual" para "sempre calculados na
hora" a partir da alocação suíte↔mesa, eliminando o risco de ficarem
desatualizados (Partes 16 e 17); uma tela "Questões e
Respostas" no menu do admin, explicando em linguagem simples as 10
funcionalidades mais importantes do app pra quem for operá-lo (Parte 18);
telas da camareira simplificadas pra só "hoje" e ajustes de layout dos
cards de tarefa (Parte 19); as cores de mesa ocupada/vaga invertidas, com
receita própria por tema (Parte 20); e a aba "Hoje" virando
sempre o padrão (mesmo em Mesas do Café, que antes era exceção) nas três
telas com seletor Hoje/Amanhã, além de ajustes de layout menores (Parte
21). Numa leva mais recente (Partes 22 a 29, 17–20/09/2026): o registro de
Início/Término/Duração de cada serviço da camareira (Resumo Executivo e
Histórico); a correção de um problema de fronteira na API da Stays que
fazia a sincronização perder saídas cujo check-out caía exatamente no dia
consultado; ajustes finos na distribuição de suítes pelas mesas do café
(só a Mesa 07 pode reunir mais de uma suíte) e a exibição do consumo de
frigobar/bar no detalhe de um serviço concluído visto pelo admin; a
possibilidade de a camareira cancelar a própria escolha de uma suíte; o
lançamento de frigobar passando a ser sempre aditivo; a alocação de
suítes por mesa migrando dos antigos cards por mesa para um diálogo
aberto ao clicar na própria mesa do layout, com destaque visual pras
mesas editadas manualmente e um segundo botão de sincronização que
preserva edições; e uma reformulação da comissão, que passou a depender
da quantidade de suítes elegíveis pro café (não mais da alocação efetiva
numa mesa), com o valor de cada mês fechado congelado no Histórico — essa
reformulação expôs, já em produção, um bug real de sincronização de
mesas, corrigido na mesma leva junto com a atualização completa da tela
"Questões e Respostas" pra refletir tudo isso. Em seguida (Partes 30 a
33, 21/09/2026): uma comissão de 10% do bar da piscina por camareira,
atribuída a quem lançou cada comanda originalmente, com a numeração da
comanda passando a ser sequencial pelo mês inteiro em vez de por conta do
quarto; a possibilidade de a camareira isentar a taxa de serviço de 10%
numa conta específica (ela não é obrigatória por lei), o que também tira
a comissão só das comandas daquela conta; o Resumo Executivo
reestruturado como um hub — 5 cards de consulta rápida do mês no topo e
um menu abaixo levando a telas de detalhe, cada uma com botão de voltar;
e uma nova tela nesse menu, "Suítes vagas e limpas, disponíveis para
alugar", com a regra de negócio (o que conta como "disponível" e como
"limpa") desenvolvida junto com o proprietário em várias rodadas de
crítica antes de implementar. Em seguida, os três pares de botão de
sincronização com a Stays (antes um em cada tela) foram unificados num
só, no Resumo Executivo; e a antiga "comissão das camareiras" (café da
manhã) ganhou nome próprio, "Comissão de serviços nas suítes e no café",
e passou a ser repartida entre as camareiras por uma nota de qualidade
de serviço (editável, 0 a 10) combinada com o percentual de serviços de
cada uma, com um demonstrativo em PDF/e-mail gerado sob demanda pelo
botão "Calcular comissão do último período" na tela "Comissões das
camareiras" (antes só a comissão de 10% do bar) — esse período fecha
sempre no dia 25, não no fim do mês, e a conta de teste "admin-camareira"
nunca entra em nenhum cálculo de comissão.

## Onde está

- **Repositório**: https://github.com/jmalufjr/APP-CAMAREIRAS-VILA-CORADA (branch `main`, deploy automático a cada push)
- **Produção**: https://app-camareiras-vila-corada.vercel.app
- **Banco**: projeto Supabase próprio (Postgres + Auth + Row Level Security)

## Stack

Next.js 16 (App Router) + TypeScript + Tailwind CSS v4 + shadcn/ui
(`@base-ui/react`) + Supabase (Postgres/Auth/RLS) + Recharts + next-themes.
Toda mutação de dados passa por Server Actions (`src/lib/actions/*.ts`); não
há rotas de API REST nem uso do cliente Supabase do navegador — leitura
também é feita em Server Components.

## Fases de desenvolvimento (ordem em que foi feito)

1. **Fundação**: scaffold Next.js + Tailwind + shadcn/ui; clientes Supabase
   (browser/server/admin/middleware); schema SQL inicial (`supabase/schema.sql`)
   e seed (`supabase/seed.sql`) com os 11 quartos, itens de checklist
   (arrumação/preparação), categorias de ocorrência e 9 mesas do café; tema
   visual (paleta clara/escura da marca, fontes) e logo provisório.
2. **Autenticação e layout base**: login por seleção de nome pré-cadastrado
   + senha (Supabase Auth); middleware de proteção de rotas por papel
   (admin/camareira); sidebars separadas por papel, responsivas (menu Sheet
   no mobile).
3. **CRUD administrativo core**: Quartos, Camareiras (criação via Auth Admin
   API, reset de senha), Checklists & Ocorrências (itens por tipo de
   trabalho e por quarto, categorias de ocorrência), valor da comissão.
4. **Mesas do café**: layout arrastável, CRUD de mesas, hóspedes por mesa
   (hoje/amanhã), cálculo de comissão.
5. **Planejamento diário e execução pelas camareiras**: admin define tipo de
   trabalho por quarto/dia; camareira preenche checklist, registra
   ocorrências e observações, libera o quarto.
6. **Dashboard e Histórico**: cards de resumo do dia, gráfico mensal,
   tabela histórica filtrável por período com exportação CSV.
7. **Deploy em produção**: Vercel conectada ao GitHub, variáveis de
   ambiente configuradas com boas práticas (chave secreta do Supabase nunca
   exposta ao client — ver seção "Segurança" abaixo).
8. **Iterações pós-lançamento** (mudanças de requisito pedidas ao longo do
   uso — detalhadas em `PRD_Camareiras_parte01.md` seção 8):
   - Modo claro/escuro com **dois** temas escuros (bordô e azul), seletor de
     3 opções em todas as telas.
   - Logo oficial (PNG, troca automática por tema) substituindo o
     desenho provisório; padronização do lettering "Vila Corada / CAMAREIRAS".
   - **Mudança de fluxo importante**: camareira passou a escolher o próprio
     quarto entre os disponíveis, em vez de o admin atribuir manualmente.
   - Terceiro tipo de trabalho **"Troca"** + renomeação
     "Preparação" → **"Preparação Chegada"**.
   - Seletor Hoje/Amanhã no Planejamento diário (componente reutilizável
     `DateSwitcher`).
   - Nova tela **Chegadas & Saídas** (admin edita, camareira lê).
   - Limite de 10 hóspedes por mesa (independente da capacidade configurada)
     + campo de observações por mesa, visível também no dashboard do admin.
   - Renomeação "Ocorrências" → **"Ocorrências Manutenção"** em todo o app;
     novas telas de visibilidade para o admin (`/ocorrencias`,
     `/ocorrencias/[data]`, `/ocorrencias/historico`) com ranking das 10
     categorias mais frequentes; mesma coluna/ranking adicionados ao
     `/historico` geral.
   - Duas novas categorias de ocorrência: "Mau cheiro quarto" e
     "Mau cheiro banheiro".
   - `PRD_Camareiras_parte01.md` criado como PRD vivo, atualizado com todo
     esse changelog.
9. **Parte 02 — módulo de Manutenção** (branch `feature/manutencao`,
   implementada, testada e **mesclada em `main`/implantada** — detalhada na
   seção "Parte 02 do projeto" abaixo e em `PRD_Camareiras_parte02.md`):
   - Novo papel **"Funcionário de Manutenção"**; tela "Camareiras" virou
     **"Usuários"** (cadastra os dois papéis).
   - **Ocorrências de manutenção** ganharam ciclo de vida
     pendente → selecionada → resolvida, com tela própria para o
     funcionário de manutenção selecionar/resolver.
   - Módulo de **Manutenção Preventiva** novo: categorias e itens
     recorrentes (9 categorias × ~10 itens, seed baseado em boas práticas
     do setor), com tela do funcionário organizada em cards por
     categoria+semana e dashboard do admin por semana.
   - Item de menu "Checklists & ocorrências manutenção" renomeado para
     **"Listas"**.
   - Lição de arquitetura importante: transições de estado sensíveis
     (selecionar/resolver/concluir) usam funções `security definer` no
     Postgres em vez de policies de RLS de UPDATE combinadas — ver
     "Regras específicas desta parte 02" abaixo.
10. **Parte 03 — reorganização de "Listas", ordenação de itens e datas de
    manutenção preventiva** (feita direto em `main`, pós-merge da parte 02):
    - **Latência no checklist da camareira**: o toque num item esperava um
      round trip completo ao servidor (1 select + até 3 updates) e depois
      um `router.refresh()` de página inteira antes do "X" aparecer.
      Resolvido com UI otimista no cliente (estado local atualizado no
      clique, sem esperar o servidor) + a função `security definer`
      `toggle_daily_room_task_check` (migration 012), que colapsa as
      idas ao banco em 1 round trip.
    - **"Listas" virou um submenu vertical** em vez de abas: `/checklists`
      lista Arrumação, Troca, Preparação Chegada, Ocorrências Manutenção,
      Manutenção Preventiva, Quartos e Layout & mesas, cada um como rota
      própria com botão "Voltar" (`src/components/shared/back-link.tsx`).
      **Quartos** foi movido de `/quartos` para `/checklists/quartos`, e
      **só a aba "Layout & mesas"** (não a tela inteira "Mesas do café")
      foi movida para `/checklists/mesas` — "Mesas do café" continua no
      menu principal, agora só com "Hóspedes de hoje/amanhã" e o valor da
      comissão (`src/app/(admin)/mesas/gerenciar/guests-admin-panel.tsx`).
    - **Ordenação de itens**: o admin escolhe a posição (inclusive
      primeira/última) de um item ao criar ou editar, tanto em
      `checklist_items` (arrumação/troca/preparação) quanto em
      `maintenance_items` (compartilhada entre técnico e não técnico da
      mesma categoria). Implementado com as funções `security definer`
      `reorder_checklist_items`/`reorder_maintenance_items` (migration
      013), que recebem a lista completa de ids já na ordem final e
      reescrevem `position` de todos em 1 round trip. Cada card mostra o
      número da posição atual e anima (técnica FLIP, sem lib nova) ao
      reordenar.
    - **Data inicial da manutenção preventiva**: `maintenance_categories`
      ganhou `start_date` (data da primeira manutenção da categoria); cada
      `maintenance_items` tem `follows_category_start_date` (padrão true)
      e seu próprio `start_date` opcional para quando um item precisa de
      cronograma independente. `next_due_date` é recalculada a partir
      dessas datas por `compute_next_due_date`/`recompute_category_schedule`/
      `recompute_item_schedule` (migration 014) — **não** substitui o
      reagendamento "flutuante" já existente ao concluir um item
      (`next_due_date = current_date + periodicidade`), que continua
      valendo depois da primeira conclusão.
    - **Bug real encontrado em teste**: as chamadas `supabase.rpc(...)` de
      reordenação/recálculo não checavam `.error` — quando a migration 013
      ainda não tinha sido rodada no banco, a Server Action retornava
      sucesso mesmo sem reordenar nada, e só apareceu porque o usuário
      testou manualmente (não em `npm run build`/`lint`). Lição: **toda**
      chamada a `supabase.rpc()` numa Server Action precisa checar
      `.error` e devolvê-lo, nunca assumir sucesso.
    - **`daily_room_task_checks` é um snapshot**: os itens de uma tarefa do
      dia são copiados de `room_checklist_items` só no momento em que o
      admin define o tipo de trabalho do quarto naquele dia
      (`setRoomTask`); um item de checklist criado depois não aparece
      retroativamente em tarefas já criadas. `createChecklistItem` agora
      faz esse *backfill* automaticamente, mas só nas tarefas do mesmo
      tipo/quarto que ainda não estão `concluido` — tarefas já concluídas
      nunca são alteradas.
    - Realce sutil (pontinho, não fundo colorido — fundo colorido lia como
      "selecionado") nos 3 itens mais usados do menu do admin
      (Planejamento diário, Chegadas & saídas, Mesas do café).
11. **Parte 04 — Consumo de Bar e Frigobar** (feita direto em `main`, pós
    parte 03):
    - **Catálogos novos** geridos em "Listas": `minibar_items` (frigobar —
      "Consumo de Frigobar", `/checklists/frigobar`, seed com 5 itens) e
      `poolbar_items` (bar da piscina — "Bar da Piscina",
      `/checklists/poolbar`, com `category` opcional para agrupar em
      Petiscos/Bebidas, seed com as ~19 itens do cardápio real).
    - **Ciclo de conta único por quarto**, compartilhado entre frigobar e
      bar da piscina: `room_bills.status` = `aberta → fechada → reaberta →
      paga`, com no máximo 1 conta não-paga por quarto (unique index
      parcial). O consumo (`room_bill_minibar_items`/`room_bill_poolbar_items`)
      não é mais vinculado a uma tarefa/dia específico — é um valor por
      (conta, item) que qualquer camareira/admin pode somar enquanto a
      conta estiver aberta ou reaberta; ao fechar, a camareira fica
      bloqueada (RLS); ao marcar como paga, nasce automaticamente uma conta
      nova `aberta` para o quarto. `src/lib/room-bills.ts` tem o helper
      `getOrCreateCurrentBill`, que chama a função `security definer`
      `ensure_room_bill` (necessária porque INSERT direto em `room_bills` é
      admin-only via RLS, mas a camareira precisa poder garantir a conta de
      um quarto novo na primeira vez que lança consumo nele).
    - **Telas**: camareira lança frigobar dentro do checklist de cada
      tarefa (`/tarefas/[taskId]`, mesmo componente `ChecklistDetail`) e bar
      da piscina numa tela própria (`/bar-piscina`, menu principal dela) —
      ambas em formato **acordeão** (`src/components/ui/accordion.tsx`,
      novo wrapper de `@base-ui/react/accordion`), não mais cards em grid:
      um card em grid com ~19 itens de nomes longos cortava o campo de
      quantidade; o acordeão dá largura de tela inteira a cada quarto
      expandido. Admin gerencia tudo em `/frigobar` ("Consumo de Bar e
      Frigobar", também acordeão): cada quarto mostra os totais de
      frigobar e bar da piscina, taxa de serviço de 10% sobre o bar, total
      geral, botões "Fechar a conta" / "Pagamento efetuado" /
      "Editar/reabrir conta" (este último libera campos de quantidade
      editáveis ali mesmo, tanto de frigobar quanto de bar da piscina).
    - **Histórico e "Resumo executivo" (dashboard, ex-"Dashboard")**
      ganharam cards de frigobar e bar da piscina (nessa ordem) iguais aos
      já existentes de mesas/comissão: tabela item×quantidade×total por
      período/mês atual/mês anterior, e dois gráficos de pizza (% no mês /
      % desde o início). Como o consumo não tem mais data própria, esses
      totais somam pela data em que a conta foi **paga** (`paid_at`), não
      pela data do lançamento.
    - **Gráficos de pizza**: nome do item sobreposto na própria fatia
      (fonte pequena, halo na cor do card por trás do texto para continuar
      legível em qualquer cor de fundo), só para os 5 maiores itens; a
      lista de nome+percentual fica só na legenda abaixo do gráfico — a
      `<Legend>` do Recharts foi trocada por uma lista HTML própria porque
      a legenda automática colidia com os rótulos externos quando havia
      muitos itens pequenos.
    - **Bug real corrigido nesta parte**: uma `<TableRow>` de totais
      (tabela "Resumo diário" do histórico) estava fora de `<TableBody>`/
      `<TableFooter>`, direto como filha de `<Table>` — inválido em HTML,
      causava erro de hidratação. Corrigido envolvendo com `<TableFooter>`
      (já existia no componente base `src/components/ui/table.tsx`, só não
      estava sendo usado). Pré-existente, não introduzido por esta parte.
12. **Parte 05 — Comandas de bar da piscina** (feita direto em `main`, pós
    parte 04; requisitos completos em `PRD-comandas.md`):
    - **Consumo de bar deixou de ser um valor editado por item** e passou a
      vir de **comandas** (pedidos por quarto): `bar_comandas` (numeração
      `sequence_number` sequencial **por conta** — reinicia em 1 sempre que
      o quarto ganha uma conta nova ao ser paga — e status `original` /
      `cancelada` / `editada`; não existe um quarto estado "em edição"
      persistido, foi decisão explícita do proprietário não gravá-lo) e
      `bar_comanda_items` (item + quantidade + preço no momento do pedido).
      Substituem `room_bill_poolbar_items` (migration 016), removida nesta
      parte (migration 018). Frigobar não mudou em nada.
    - **Todas as transições passam por funções `security definer`**
      (`submit_comanda`/`edit_comanda`/`cancel_comanda`), seguindo o padrão
      já estabelecido — nunca INSERT/UPDATE direto pela camareira. Editar
      uma comanda também permite trocar o quarto (decisão explícita do
      proprietário, ao contrário da minha recomendação inicial): a comanda
      passa a pertencer à conta corrente do novo quarto, com nova
      numeração se for uma conta diferente.
    - **Fechar/reabrir/marcar como paga a conta do quarto virou ação da
      camareira**, não mais do admin: `close_room_bill`/`reopen_room_bill`/
      `pay_room_bill` (também `security definer`) substituíram os UPDATEs
      diretos que existiam em `src/lib/actions/room-bills.ts` desde a parte
      04 — mesma lógica de antes, só a checagem de papel muda de
      `is_admin()` para a nova `is_camareira()`.
    - **Telas novas da camareira**: "Comanda" (`/comanda` — lista de
      comandas ativas + botão "Novo pedido") e o formulário de pedido
      (`/comanda/novo` e `/comanda/[id]/editar`, mesmo componente
      `comanda-form.tsx` para criar e editar), com seletor de quantidade em
      stepper (+/-) em vez de campo numérico — exigência explícita do
      proprietário para não deixar a camareira digitar números. A antiga
      tela "Consumo de Bar da Piscina" da camareira (`/bar-piscina`) virou
      "Consumo por quartos": mesmo acordeão e mesmas ações que a extinta
      tela do admin (fechar/reabrir/pagar), com a diferença de que a seção
      de bar agora é só leitura (soma das comandas ativas do quarto) e só o
      frigobar continua editável ali.
    - **Tela do admin `/frigobar` virou só leitura**, com duas abas
      (`src/components/ui/tabs.tsx`): "Lista de comandas do bar"
      (`comandas-list-panel.tsx`, mesmo componente de detalhe
      `src/components/shared/comanda-detail-dialog.tsx` reaproveitado da
      tela da camareira) e "Consumo por quartos" (`frigobar-rooms-panel.tsx`,
      sem nenhum botão de ação nem campo editável).
    - **Lição de eficiência**: o modal de "ver itens da comanda" não busca
      dados sob demanda ao clicar — `getActiveComandas()` já traz os itens
      de cada comanda embutidos na mesma consulta da lista. Uma primeira
      versão buscava os itens num `useEffect` ao abrir o modal, mas isso
      cai na regra de lint `react-hooks/set-state-in-effect` (evitar
      `setState` direto dentro de um efeito) e, mais importante, introduz
      um round trip extra por clique — evitado ao carregar tudo de uma vez
      no primeiro carregamento da página, coerente com o requisito de
      "processamento rápido, sem delays".
    - **Bug real encontrado em teste manual**: `edit_comanda` já bloqueava
      editar uma comanda quando a conta do quarto de **destino** estava
      fechada, mas `cancel_comanda` não checava status nenhum — permitia
      cancelar uma comanda de um quarto com a conta fechada, contrariando a
      regra de que nada pode ser feito numa comanda depois que a conta é
      fechada. Corrigido na migration `019_comanda_closed_bill_guard.sql`:
      `cancel_comanda` passou a checar o status da conta atual da comanda, e
      `edit_comanda` passou a checar também o status da conta **original**
      da comanda (antes só olhava a de destino) — assim trocar de quarto na
      edição não vira uma forma de contornar o bloqueio. A tela também
      passou a travar proativamente (steppers, seletor de quarto e os dois
      botões desabilitados + aviso) assim que a comanda editada pertence a
      uma conta fechada, em vez de só mostrar o erro depois de tentar
      salvar/cancelar.
    - **Bug encontrado em teste manual, RLS de `profiles`**: a tela
      "Comanda" da camareira mostrava "—" no lugar do nome de quem fez a
      última ação sempre que essa ação foi de OUTRA camareira. Causa: a
      única policy de select em `profiles` era "própria linha ou admin" — o
      join embutido pro nome de created_by/last_action_by falha
      silenciosamente (volta null) quando o dono da linha é outra
      camareira. Corrigido com a policy `profiles_camareira_select_camareiras`
      (migration `022`), mesmo padrão já usado para o funcionário de
      manutenção ver colegas camareiras.
13. **Parte 06 — Recibo em PDF por e-mail e pagamento por PIX** (feita
    direto em `main`, pós parte 05):
    - **PDF do recibo gerado sob demanda, sem persistir arquivo nenhum**:
      `src/lib/receipt-pdf.tsx` usa `@react-pdf/renderer` (`renderToBuffer`)
      pra montar o PDF a partir dos dados já existentes no banco (itens de
      frigobar/bar, totais) toda vez que é preciso — tanto pro link "Ver
      PDF" do admin quanto pro anexo do e-mail (envio automático e
      reenvio). Decisão deliberada de não usar nenhum serviço de storage
      (Supabase Storage/Vercel Blob): como os dados de uma conta paga são
      imutáveis, reconstruir o PDF sempre a partir do banco é mais simples
      e sempre fiel, sem arquivo órfão pra gerenciar.
    - **E-mail só no pagamento, nunca no fechamento**: `pay_room_bill`
      (migration `023`) passou a devolver o id da conta paga (antes era
      `void`) pra `markRoomBillPaid` conseguir gerar e mandar o recibo
      daquela conta específica por e-mail (via Resend) logo em seguida — só
      pro e-mail fixo da contabilidade, nunca por quarto/hóspede. Envio é
      **melhor esforço**: nunca lança erro nem bloqueia a confirmação de
      pagamento pra camareira — o resultado (sucesso/falha) fica gravado em
      `room_bills.receipt_email_sent` via a função `mark_receipt_email_sent`
      (checa `is_camareira() or is_admin()`, já que tanto o envio
      automático quanto o reenvio manual do admin passam por ela).
    - **E-mail de destino configurável pelo admin, não fixo por variável de
      ambiente** (adicionado logo depois, ainda dentro desta parte):
      migration `024_receipt_settings.sql` criou a tabela singleton
      `receipt_settings` (mesmo padrão de `commission_settings`) com a
      coluna `accounting_email`; um card "E-mail da contabilidade" no final
      da aba "Consumo por quartos" do admin (dentro de
      `frigobar-rooms-panel.tsx`) deixa esse e-mail editável ali mesmo, sem
      precisar mexer em variável de ambiente nenhuma.
    - **Domínio de envio verificado no Resend**: `consumos.vilacorada.com.br`
      — um subdomínio dedicado (não o domínio raiz do site nem `www`),
      registrado como domínio próprio no Resend com os registros DKIM (TXT)
      e SPF (2 CNAME) adicionados manualmente no painel DNS do Registro.br
      (o domínio já roda nos servidores DNS do próprio Registro.br). Escolha
      deliberada de subdomínio em vez do domínio raiz: isola a reputação de
      envio deste sistema automatizado de um futuro e-mail "de verdade" da
      pousada no domínio principal. Remetente padrão
      `recibos@consumos.vilacorada.com.br` (`src/lib/actions/room-bills.ts`,
      função `sendReceiptEmail`), sobrescrevível pela variável de ambiente
      opcional `RECEIPT_FROM_EMAIL` caso precise trocar no futuro.
    - **Admin vê e reenvia, camareira nunca vê o PDF**: a aba "Consumo por
      quartos" do admin, na seção "Contas pagas (últimos 7 dias)"
      (`frigobar-rooms-panel.tsx`), ganhou um botão "Ver PDF" (aponta pra
      `/api/room-bills/[billId]/receipt`, uma Route Handler que gera o PDF
      na hora e checa `role === "admin"` manualmente — rotas de API não
      passam pelo middleware de proteção por papel, que só olha caminhos de
      página) e, quando `receipt_email_sent` é `false`, um badge vermelho
      "E-mail não enviado" já visível no card fechado do acordeão + um
      aviso destacado + botão "Reenviar e-mail". A camareira não tem acesso
      a nada disso — nem o link do PDF nem o resultado do envio aparecem em
      nenhuma tela dela.
    - **Pagamento por PIX é uma imagem estática, não um QR dinâmico**: a
      camareira, com a conta fechada, tem um botão "Pagar com PIX" que abre
      `/bar-piscina/pix/[roomId]` — mostra a imagem `public/pix-qrcode.png`
      (chave PIX fixa da pousada, sem valor embutido) + o valor total da
      conta como texto ao lado, pro hóspede digitar manualmente ao pagar. A
      imagem fica num fundo branco fixo (não segue o tema escuro do app) e é
      renderizada com `<img>` simples, não `next/image` — de propósito,
      pra não passar pelo otimizador de imagem do Next.js (recompressão/
      reamostragem que poderia degradar a nitidez de um QR code, que precisa
      de bordas nítidas pra ser lido pela câmera).
    - **Lição de teste**: `@react-pdf/renderer` (via sua dependência
      `@react-pdf/hyphenate`) falha com `ERR_PACKAGE_PATH_NOT_EXPORTED`
      quando rodado fora do bundler do Next.js (testado isoladamente via
      `npx tsx`) — o pacote é ESM-only e algo no caminho de resolução do
      `tsx` tenta um `require()` CJS num subpath que só tem condição
      `import`. **Isso não é um bug real** (o bundler do Next.js resolve
      normalmente); a forma correta de testar geração de PDF nesta stack é
      sempre através de uma rota/Server Action real rodando no `next dev`,
      nunca isolado via `tsx`/`ts-node`.
14. **Parte 07 — Mesa quadrada no layout de mesas** (feita direto em
    `main`, pós parte 06): novo formato de mesa `table_shape` = `'square'`
    (migration `025_mesa_quadrada.sql`), ao lado dos já existentes `round`/
    `rect`. O lado da quadrada usa o mesmo tamanho fixo 70×70 já usado pela
    redonda (só o retângulo tem largura/altura diferentes entre si) — a
    diferença entre as três é só visual: círculo (`rounded-full`), quadrado
    de cantos discretamente arredondados (`rounded-md`) e retângulo de
    cantos mais arredondados (`rounded-2xl`, como antes). Como
    `TableLayoutCanvas` (`src/components/shared/table-layout-canvas.tsx`)
    é o único componente que desenha o formato — reaproveitado tanto no
    editor de layout do admin (`/checklists/mesas`) quanto na visão da
    camareira (`/mesas`) — bastou uma mudança nesse componente para
    impactar as duas telas ao mesmo tempo, sem duplicação.
15. **Parte 08 — Início do uso real: limpeza de dados de teste, stepper de
    frigobar e ambiente local isolado** (15/09/2026, feita direto em
    `main`, pós parte 07):
    - **Zeramos os dados de teste do banco de produção** no dia em que o
      app começou a ser usado de verdade: apagadas todas as linhas de
      `daily_room_tasks` (com `daily_room_task_checks`/
      `daily_room_task_occurrences` em cascata), `daily_breakfast`,
      `daily_arrivals`, `daily_departures`, `maintenance_completions` e
      `room_bills` (com `room_bill_minibar_items`/`bar_comandas`/
      `bar_comanda_items` em cascata) — todas datadas antes de hoje.
      **Preservado**: `rooms`, `breakfast_tables` (layout atual),
      catálogos (`checklist_items`, `minibar_items`, `poolbar_items`,
      `occurrence_categories`, `maintenance_categories`) e `profiles`
      (usuários, incluindo uma conta `admin-camareira` de origem
      duvidosa que o proprietário optou por não mexer por enquanto). Os
      94 `maintenance_items` que tinham `status = 'selecionada'` presa de
      teste voltaram para `'pendente'`, e `next_due_date` de todos foi
      recalculada (hoje, para quem não tem `start_date` real configurada;
      preservada para os poucos itens/categorias que já tinham uma data
      real própria) — sem isso o funcionário de manutenção veria itens
      "já selecionados" por ninguém de verdade.
    - **Quantidade de frigobar lançada pela camareira virou seletor +/-**
      (igual à comanda de bar), em vez de campo de texto numérico —
      exigência explícita do proprietário, igual ao motivo já documentado
      para a comanda (evitar a camareira precisar digitar números). O
      stepper foi extraído para um componente compartilhado,
      `src/components/shared/quantity-stepper.tsx` (antes só existia
      dentro de `comanda-form.tsx`), e passou a ser usado nos dois lugares
      onde a camareira lança frigobar: o checklist do quarto
      (`checklist-detail.tsx`) e a tela "Consumo por quartos"
      (`consumo-quartos-panel.tsx`, ao reabrir uma conta fechada pra
      editar). Cada clique no `+`/`-` já salva na hora (não existe
      "blur"/confirmação separada como no campo de texto antigo).
    - **Ambiente de desenvolvimento local deixou de compartilhar o banco
      de produção** — decisão tomada porque o app entrou em uso real e
      testes locais não podem mais poluir dados/estatísticas reais. Ver
      `README.md` seção 4 para o passo a passo completo. Resumo: Supabase
      rodando localmente via Docker (`npx supabase start`), configurado
      em `supabase/config.toml` (criado por `npx supabase init`, sem
      precisar instalar o CLI globalmente). **Detalhe técnico
      importante**: `[db.migrations]` e `[db.seed]` estão **desabilitados**
      nesse config — `supabase/migrations/` começa em `002` (não existe
      uma migration `001`; o schema inicial foi aplicado direto no painel
      da nuvem antes deste projeto usar o CLI), então o replay automático
      de migrations que `supabase start`/`db reset` fariam por padrão
      quebra contra um banco vazio. Por isso o bootstrap do banco local é
      manual, sempre `schema.sql` **antes** de `seed.sql`, direto via
      `docker exec -i supabase_db_APP_Camareiras_Vila_Corada psql -U
      postgres -d postgres -f -` (não via `supabase db query -f`, que não
      aceita arquivos com múltiplos comandos SQL). `.env.local` agora
      aponta para o Supabase local por padrão; as credenciais reais da
      nuvem foram movidas para `.env.local.cloud` (nunca versionado, só
      para o caso raro de precisar testar contra produção). De propósito,
      `.env.local` local **não** tem `RESEND_API_KEY` configurada — sem
      ela, o envio de recibo por e-mail falha silenciosamente (já é
      "melhor esforço" por design) em vez de mandar e-mail de teste de
      verdade pra conta real da contabilidade.
16. **Parte 09 — Novos checklists de saída/chegada e configuração diária de
    mesas do café** (16/09/2026, feita direto em `main`, pós parte 08;
    testada primeiro no ambiente local via Docker antes de aplicar em
    produção, seguindo o fluxo descrito na Parte 08):
    - **"Preparação Chegada" renomeado para "Saída com Chegada"** (só o
      rótulo — o valor do enum continua `preparacao`) e dois checklists
      novos: **"Somente Saída"** e **"Somente Chegada"**, cobrindo os três
      cenários possíveis de giro de quarto — arrumação/troca não mudaram.
      "Saída com Chegada" e "Somente Saída" compartilham a mesma lista de
      22 itens (limpeza completa, já que mesmo um quarto só com saída pode
      receber reserva de última hora) mais 2 itens novos de conferência
      (pertences esquecidos do hóspede que saiu / itens do quarto como
      chaves e controles que não podem ter sido levados); só não têm
      itens de boas-vindas, que dependem de uma chegada com data certa.
      "Somente Chegada" (23 itens) parte da mesma base mas os itens de
      limpeza viram uma revisão mais leve (quarto já foi limpo numa
      "Somente Saída" anterior), sem os itens de pertences esquecidos, e
      ganha itens de boas-vindas (chocolate, flor, cheirinho) e ênfase em
      testar o funcionamento dos aparelhos. Migration
      `026_checklists_saida_chegada.sql` (enum novo + conteúdo dos itens
      + associação a todos os quartos) e `schema.sql`/`seed.sql`
      atualizados para instalações novas. A tela de planejamento diário,
      o menu "Listas", a tela da camareira e o histórico já eram
      genéricos o bastante (dirigidos por `TASK_TYPE_OPTIONS`/
      `TASK_TYPE_LABELS` em `src/lib/task-type.ts`) pra aceitar os tipos
      novos sem mudança — só `src/app/(admin)/historico/history-tables.tsx`
      precisou ser generalizado (tinha 3 colunas de tipo de trabalho
      fixas no código, viraram um loop sobre `TASK_TYPE_OPTIONS`).
    - **Bug real corrigido nesta parte**: o seletor de tipo de trabalho no
      planejamento diário (`planning-board.tsx`) voltava a mostrar o valor
      cru do enum (ex.: "preparacao") em vez do rótulo assim que uma opção
      era selecionada — o componente `Select` do Base UI só "adivinha" o
      rótulo a partir do item quando o menu está montado; ao fechar, sem
      um jeito explícito de resolver o rótulo, ele cai pro valor cru.
      Corrigido passando uma função pro `<SelectValue>` (`children` como
      `(value) => label`), o padrão oficialmente documentado pelo Base UI
      pra esse caso — não testado nos outros `<SelectValue>` do app, então
      se o mesmo sintoma aparecer em outra tela, aplicar a mesma correção.
    - **Descrição dos itens de checklist da camareira virou um popover**:
      antes aparecia sempre abaixo do nome do item, em fonte pequena
      (`checklist-detail.tsx`); ocupava espaço demais no celular. Agora só
      o nome do item aparece (fonte maior, `text-base`), com um botão de
      informação (ícone "i") que abre a descrição — mesmo tamanho de
      fonte do nome — num popover ancorado no próprio item (não cobre a
      tela, não navega, fecha ao clicar de novo no mesmo lugar). Vale para
      todos os checklists da camareira, que passam pelo mesmo componente.
    - **Configuração diária de mesas do café, separada do controle por
      mesa**: nova tabela `daily_breakfast_settings` (uma linha por dia,
      `total_tables` + `notes`, migration `027_daily_breakfast_settings.sql`)
      — complementa, não substitui, `daily_breakfast` (que continua
      controlando hóspedes/observação por mesa individual). Na tela do
      admin (`/mesas/gerenciar`, agora com abas "Mesas de hoje"/"Mesas de
      amanhã" em vez de "Hóspedes de hoje"/"Hóspedes de amanhã"), logo
      abaixo da data aparecem um seletor de "Total de mesas" (0 até o
      número de mesas ativas — valor manual do admin, independente da
      contagem "Total de mesas ocupadas" já existente, calculada a partir
      do hóspede lançado por mesa) e uma caixa de "Observação do dia". Os
      dois valores aparecem pra camareira em `/mesas`, cada um no seu
      próprio card, acima do layout de mesas — a observação usa
      `whitespace-pre-wrap` pra preservar exatamente as quebras de linha
      que o admin digitou (sem isso, texto em lista virava uma linha só).
      Os cards de mesa na tela do admin passaram a ser ordenados em ordem
      crescente pelo número extraído do rótulo (`"Mesa 3"` → `3`), não
      mais pela ordem de criação no banco.
17. **Parte 10 — Serviços atrasados não somem mais, cancelamento e log de 7
    dias no resumo executivo** (16/09/2026, feita direto em `main`, pós
    parte 09; testada primeiro no ambiente local antes de aplicar em
    produção):
    - **Cards "Mesas · hoje/amanhã" saíram do Resumo Executivo e foram para
      o final da tela "Mesas do café" (`/mesas/gerenciar`)** — o layout
      visual (`TableLayoutCanvas`/`TableNotesList`) reaproveita os mesmos
      dados que a tela já buscava pras abas "Mesas de hoje/amanhã", sem
      fetch novo.
    - **Nova tabela "Serviços dos últimos 7 dias"** no Resumo Executivo,
      logo abaixo dos cards "Quartos de hoje"/"Quartos de amanhã": lista
      `daily_room_tasks` com status `concluido` ou `cancelado` dos últimos
      7 dias (data, quarto, tipo, camareira), ordenada por data
      decrescente e, dentro do mesmo dia, por número do quarto crescente.
      Linha de serviço cancelado mostra "Cancelado por {nome}" em vez do
      nome de quem executou (não clicável — nunca houve nada preenchido).
      Linha de serviço concluído é clicável e abre
      `/dashboard/tarefas/[taskId]`, uma visão **somente leitura** nova
      pro admin, reaproveitando o mesmíssimo componente
      `src/components/shared/checklist-detail.tsx` da tela da camareira
      (movido de dentro de `(camareira)/tarefas/[taskId]/` pra
      `components/shared/` justamente por passar a ser usado nos dois
      lugares) — o componente já trava tudo sozinho quando
      `task.status === 'concluido'` (checkboxes, formulário de ocorrência,
      frigobar), não precisou de nenhuma prop nova de "somente leitura".
      **Decisão importante, não pedida explicitamente**: essa visão do
      admin **não mostra consumo de frigobar** — a prop `minibar` do
      `ChecklistDetail` virou opcional e a seção inteira só aparece quando
      ela é passada. Motivo: frigobar é por **conta corrente do quarto**,
      não por tarefa/dia (ver Parte 04) — mostrar "o frigobar de hoje"
      rotulado como "o que a camareira preencheu naquele dia" seria
      mostrar dado errado sempre que a conta do quarto já tiver girado
      desde então. Se quiser esse dado ali mesmo assim, dá pra reconsiderar
      (ex.: rotular claramente como "estado atual da conta", ou investir
      num snapshot de frigobar por tarefa — mudança de modelo de dados
      maior, fora do escopo desta parte).
    - **Serviços de dias anteriores não reivindicados por ninguém não
      somem mais da tela "Meus quartos" da camareira**: antes, a tela só
      buscava `daily_room_tasks` do dia corrente (`.eq('date', hoje)`), e
      um serviço `pendente` sem `assigned_to` de um dia passado ficava
      invisível pra sempre assim que o dia virava (mesmo as RLS policies
      de `daily_room_tasks` já sendo abertas por ownership, sem filtro de
      data — o corte sempre foi só na query da página). "Disponíveis para
      escolher" virou duas subseções: "Serviços de hoje" (como antes) e
      "Serviços anteriores" (`date < hoje`, `status = 'pendente'`,
      `assigned_to is null`, sem limite de quantos dias voltam). Uma
      camareira pode **escolher** um serviço anterior (mesma
      `claimTask`, sem mudança — ele passa a aparecer em "Meus quartos"
      referenciando a **data original**, não hoje) ou **cancelar**
      (`cancelTask`/`cancel_daily_room_task`, novo enum `task_status` =
      `'cancelado'` + colunas `cancelled_by`/`cancelled_at` — migration
      `028_cancelar_servico_pendente.sql`). Implementado como função
      `security definer` (checando `is_camareira()`), não mais uma policy
      de UPDATE na tabela — `daily_room_tasks` já tem duas policies de
      UPDATE pra camareira (`drt_camareira_update_own`/`drt_camareira_claim`)
      e o próprio `CLAUDE.md` já documentava o risco de combinar mais uma
      ali (ver "Convenções e decisões importantes" abaixo). "Meus quartos"
      também passou a buscar tarefas de dias anteriores ainda atribuídas à
      própria camareira (`pendente`/`em_andamento`) — sem isso, escolher um
      "serviço anterior" faria ele desaparecer de vez (não é mais "hoje",
      então não aparecia nem em "disponíveis" nem em "meus quartos").
      Cards de serviço de dia anterior mostram a data ao lado do tipo, pra
      deixar claro que não é de hoje.
18. **Parte 11 — Integração com a Stays, fase 1: Planejamento Diário**
    (16/09/2026, feita direto em `main`, pós parte 10; requisitos completos
    em `PRD_regrasdenegocio.md`; credenciais/mapeamento em `README.md`
    seção 6):
    - **Credenciais obtidas e gravadas**: `STAYS_BASE_URL` (subdomínio da
      própria conta, não um host genérico da Stays — ex.:
      `https://jmj.stays.net`), `STAYS_CLIENT_ID`/`STAYS_CLIENT_SECRET`
      (rótulos "Login"/"Senha" na tela "Chaves da API" do App Center da
      Stays) em `.env.local` e `.env.local.cloud` — **ainda não
      adicionadas na Vercel** (só necessário quando a sincronização for
      automatizada por cron; o gatilho manual atual roda a partir de
      qualquer ambiente onde essas variáveis existam).
    - **Mapeamento quarto ↔ listing**: coluna `rooms.stays_listing_id`
      (migration `029_stays_integracao_schema.sql`), já populada pros 11
      quartos — os listings da Stays já se chamam "Suite 01".."Suite 11",
      batendo exatamente com o número do quarto no app, sem ambiguidade.
      O valor usado é o campo `_id` de `GET /external/v1/content/listings`
      (formato longo, é o mesmo valor do campo `_idlisting` em cada
      reserva) — **não** o campo curto `id` (código interno da Stays).
    - **Endpoint e parâmetros verificados na prática** (não documentados
      em detalhe na doc pública): `GET /external/v1/booking/reservations`
      com `from`/`to`/`dateType=included` retorna todas as reservas cujo
      período de estadia toca alguma data do intervalo — inclusive
      hóspedes que já fizeram check-in antes de `from`. Outros valores
      possíveis de `dateType` (não usados aqui): `arrival`, `departure`,
      `creation`, `creationorig`. O campo `type` da reserva é `"booked"`
      (reserva de hóspede de verdade) ou algo como bloqueio de calendário
      do proprietário — `src/lib/stays/client.ts` já filtra só `"booked"`.
    - **Regra de preferência (PRD seção 1) implementada via coluna
      `stays_locked`** em `daily_room_tasks` (e, já preparadas no schema
      pras próximas fases, em `daily_arrivals`, `daily_departures`,
      `daily_breakfast` e `daily_breakfast_settings` — migration
      `029_stays_integracao_schema.sql`): quando `true`, a sincronização
      nunca sobrescreve a linha. `setRoomTask` (edição manual do admin no
      Planejamento Diário) grava `stays_locked = true`. A sincronização
      também nunca mexe numa linha já reivindicada por uma camareira
      (`assigned_to` preenchido) ou que já saiu do status `pendente`
      (em andamento/concluída/cancelada) — mesmo sem lock explícito,
      trabalho já em curso nunca é tocado. **Limitação conhecida, não
      resolvida ainda**: se o admin escolhe explicitamente "Sem trabalho"
      pra um quarto/dia (limpando a linha), isso *apaga* a linha em vez de
      deixar um registro travado — a sincronização pode recriar uma
      tarefa ali no próximo ciclo se a Stays ainda indicar uma reserva
      relevante. Resolver isso exigiria uma forma de representar
      "admin decidiu explicitamente que não há trabalho" sem depender da
      existência da linha (schema atual não permite `task_type` nulo).
    - **Fórmula de troca por quantidade de noites** (PRD seção 2,
      `src/lib/stays/troca-schedule.ts`, função `trocaNights`): troca a
      cada 3 noites, exceto quando o período restante desde a última troca
      (ou desde o check-in, se ainda não houve troca) é **exatamente 4**
      noites — nesse caso, em vez de 3+1, divide-se ao meio (2+2). Fórmula
      verificada contra os 7 exemplos do PRD (4,5,6,7,8,9,10 noites) antes
      de integrar; ver comentário no arquivo pra tabela completa.
    - **`src/lib/stays/derive-planning.ts`** (`deriveWorkType`): dado o
      conjunto de reservas de um quarto e uma data, decide entre
      `preparacao` (Saída com Chegada), `somente_saida`, `somente_chegada`,
      `troca`, `arrumacao` ou `null` (quarto vago) — pura, sem I/O, fácil
      de testar isolada (foi testada isolada antes de integrar).
    - **`src/lib/actions/stays-sync.ts`** (`syncStaysPlanning`): usa o
      client admin/service-role (`createAdminClient`), não a sessão do
      usuário — necessário porque essa função precisa também rodar sem
      ninguém logado quando virar um cron job (ainda não configurado
      nesta parte; por enquanto o gatilho é manual, botão "Sincronizar com
      a Stays" na tela `/planejamento`, `sync-stays-button.tsx`). Busca
      reservas de hoje+amanhã numa única chamada, deriva o tipo por quarto
      via `deriveWorkType`, e só recria a tarefa quando o tipo mudou (evita
      apagar/recriar — e perder o progresso do checklist — sem necessidade
      quando o tipo já está correto).
    - **Testado com dados reais da API de produção da Stays** (não só
      localmente com mocks): rodado contra o banco local via uma rota de
      API temporária (mesmo truque já usado antes neste projeto pra testar
      coisas que só funcionam dentro do runtime do Next.js, ex. geração de
      PDF na Parte 06) — confirmado que o quarto já escolhido por uma
      camareira foi corretamente preservado (`skipped`), e os demais
      quartos receberam o tipo de trabalho certo, batendo com o cálculo
      feito à parte num script isolado antes da integração.
    - **Sincronização de Chegadas & Saídas e Mesas do Café implementadas
      na Parte 13** (ver abaixo). **Ainda não implementado**: automação por
      cron (Vercel Cron) — por ora toda sincronização é sempre manual, via
      botão em cada tela.
19. **Parte 12 — Renomeação "Quarto" → "Suíte" e alocação de suítes no
    layout de mesas** (16/09/2026, feita direto em `main`, pós parte 11):
    - **Todo texto visível ao usuário que dizia "Quarto"/"quarto" virou
      "Suíte"/"suíte"** em todo o app — menus, títulos, placeholders,
      mensagens de erro/toast, e-mail e PDF do recibo. **Deliberadamente
      não renomeado**: identificadores internos (`rooms`, `room_id`,
      `roomId`, o tipo TS `Room`), a rota `/checklists/quartos` e nomes de
      função/componente (ex.: `RoomsTable`) — só o texto exibido mudou, o
      código interno continua em "room"/"quarto" por baixo. Comentários de
      código em português também não foram todos revisados (não são
      visíveis ao usuário; baixa prioridade). Vale como convenção daqui
      pra frente: texto novo voltado ao usuário deve dizer "suíte", nunca
      "quarto".
    - **Layout de mesas (`TableLayoutCanvas`, compartilhado entre admin e
      camareira) ganhou duas mudanças visuais**: cada mesa agora mostra o
      nome de cada suíte alocada nela ("Suíte N") com a quantidade de
      hóspedes correspondente logo abaixo — e mesas ocupadas ficam na
      tonalidade mais clara possível (contra mesas vagas, mais escuras).
      Ver `PRD_regrasdenegocio.md` seção 5 para o requisito completo,
      incluindo a Mesa 7 podendo mostrar mais de uma suíte empilhada.
    - **Nova tabela `daily_breakfast_room_assignments`** (migration
      `030_mesa_suite_assignments.sql`): associa suíte(s) a uma mesa, por
      dia, com a quantidade de hóspedes daquela suíte especificamente —
      única por (date, room_id): uma suíte só pode estar numa mesa por
      vez, sem impedir a Mesa 7 de ter várias linhas (uma por suíte).
      **Decisão importante**: essa tabela **não substitui nem realimenta
      automaticamente** `daily_breakfast.guest_count` (o total manual já
      editado pela tela, que segue comandando a comissão) — são dois
      campos independentes que o admin preenche separadamente por ora.
      Risco aceito conscientemente: os dois podem ficar
      inconsistentes entre si (nada valida que a soma das suítes bate com
      o total digitado) — populá-los a partir da mesma fonte (a futura
      sincronização "Mesas do Café" da Stays, ainda não implementada — ver
      Parte 11) resolveria isso, mas está fora do escopo desta parte.
    - **UI do admin** (`guests-admin-panel.tsx`, componente
      `TableRoomAssignments`): dentro de cada card de mesa, uma
      lista das suítes já alocadas ali (com botão de remover) e um
      seletor pra adicionar mais uma — o seletor só oferece suítes ainda
      **não** alocadas em nenhuma mesa naquele dia (calculado a partir de
      todas as `assignments` do dia, não só as da mesa em questão), pra
      não deixar duplicar uma suíte em duas mesas ao mesmo tempo (também
      garantido no banco pela constraint `unique(date, room_id)`).
20. **Parte 13 — Sincronização de Chegadas & Saídas e Mesas do Café com a
    Stays** (16/09/2026, feita direto em `main`, pós parte 12): completa as
    duas peças que a Parte 11 tinha deixado pendentes, cada uma com seu
    próprio botão "Sincronizar com a Stays" na respectiva tela do admin
    (mesmo padrão do Planejamento Diário).
    - **Chegadas & Saídas** (`syncStaysArrivalsDepartures`, em
      `src/lib/actions/stays-sync.ts`): o nome do hóspede não vem no
      payload da reserva — precisa de uma chamada extra por reserva a
      `GET /external/v1/booking/clients/{_idclient}` (`getStaysClientName`
      em `src/lib/stays/client.ts`), cujo campo `name` já vem pronto como
      "Nome Sobrenome". As respostas são cacheadas em memória durante a
      sincronização (por `_idclient`) pra não repetir a chamada à toa.
      Noites e hóspedes vêm direto da reserva (`checkInDate`/`checkOutDate`/
      `guests`). Chegada sincroniza quando `checkInDate === data`; saída
      quando `checkOutDate === data` — só a existência da linha é
      sincronizada pro caso de saída (não há outro campo). `stays_locked`
      grava true sempre que o admin cria manualmente (`createArrival`/
      `createDeparture`) ou edita um campo sincronizável (`updateArrival`
      só trava se nome/noites/hóspedes mudou — editar só horário
      previsto/observações nunca trava, conforme a exceção do PRD seção 3).
    - **Mesas do Café** (`syncStaysBreakfastTables`, mesmo arquivo): decide
      quais suítes estão ocupadas num dia (`checkInDate < data <=
      checkOutDate` — inclui quem sai naquele dia, já que toma café antes
      de ir embora; exclui quem chega naquele dia, que só terá café no dia
      seguinte) e roda o algoritmo de distribuição por
      proximidade da vista do mar (`src/lib/stays/derive-breakfast.ts`,
      função pura `assignRoomsToTables`, verificada com casos sintéticos
      antes de integrar — mesmo rigor já usado para `trocaNights` na Parte
      11): suítes de 3 hóspedes vão pra Mesa 1 (a primeira) e Mesa 7 (as
      demais); suítes de 1-2 hóspedes preenchem as "mesas normais" (2, 3,
      4, 5, 6, 8, 9) na ordem 5→9→3→4→8→2→6; qualquer sobra que não coube
      em lugar nenhum vai pra Mesa 7 como última alternativa. Grava o
      resultado em `daily_breakfast_room_assignments` **e** soma os
      hóspedes por mesa pra `daily_breakfast.guest_count` (resolvendo o
      risco de inconsistência entre os dois campos, já apontado como
      pendente na Parte 12) — cada um respeitando seu próprio
      `stays_locked`.
    - **Nova coluna `daily_breakfast_room_assignments.stays_locked`**
      (migration `031_breakfast_assignment_lock.sql`): quando o admin
      atribui/move uma suíte manualmente (`setTableRoomAssignment`), a
      linha trava e a sincronização passa a ignorá-la, preservando a
      escolha do admin pro resto do dia (regra de preferência do PRD seção
      1). **Limitação conhecida, aceita conscientemente por ora**: o
      botão de remover uma alocação (`removeTableRoomAssignment`) não deixa
      nenhum rastro de que aquela suíte foi removida de propósito — como a
      linha simplesmente deixa de existir, a próxima sincronização pode
      recriá-la se a suíte continuar ocupada segundo a Stays. Contornável
      na prática movendo a suíte pra outra mesa em vez de só removê-la
      (isso sim trava). Resolver de verdade exigiria uma "lápide" (linha
      marcando "suíte X removida de propósito no dia Y"), deixado de fora
      por ora por não ter sido pedido e por adicionar complexidade nova ao
      modelo de dados.
    - **Testado com dados reais da API de produção da Stays**, mesmo
      truque de rota de API temporária + bypass temporário do middleware já
      usado na Parte 11 (e antes, na Parte 06 pra PDF) — confirmado
      chegadas com nome/noites/hóspedes corretos e mesas distribuídas na
      ordem esperada, ambos limpos do código depois do teste.
    - **Não implementado nesta parte** (documentado como pendência menor em
      `PRD_regrasdenegocio.md` seção 4): os quatro campos novos de
      `daily_breakfast_settings` (quantidade de mesas de 1/2/3 hóspedes,
      hóspedes na Mesa 07) — as colunas já existem (Parte 11) mas ainda não
      têm sincronização nem tela de edição própria.
21. **Parte 14 — Cron de sincronização automática, sincronização manual
    forçada e UI dos 4 campos de contagem de mesas** (16/09/2026, feita
    direto em `main`, pós parte 13):
    - **Sincronização automática por Vercel Cron**: novo endpoint
      `src/app/api/cron/stays-sync/route.ts` (GET) chama, em sequência,
      `syncStaysPlanning`, `syncStaysArrivalsDepartures` e
      `syncStaysBreakfastTables` **sem** `force` — ou seja, respeita a
      regra de preferência normalmente, exatamente como se fosse mais um
      clique nos três botões antigos. Configurado em `vercel.json`
      (`crons: [{ path: "/api/cron/stays-sync", schedule: "0 9 * * *" }]`
      — todo dia às 9h UTC, ~6h em Brasília, antes do início do
      expediente). Protegido pelo padrão recomendado pela própria Vercel:
      checa `Authorization: Bearer ${CRON_SECRET}`, responde 401 sem essa
      variável configurada ou com valor errado — nunca roda "aberto".
      **Assumido plano Hobby** (nenhum "team" encontrado na conta Vercel
      via API): só 1 execução por dia é garantida nesse plano; se o
      proprietário estiver num plano Pro, pode editar `vercel.json` pra
      rodar com mais frequência (ex.: `"0 * * * *"`, de hora em hora).
    - **`src/lib/supabase/middleware.ts` (proxy)**: `/api/cron/*`
      adicionado ao `isPublic` — sem isso, o proxy redirecionaria a
      chamada do Vercel Cron (que não manda cookie de sessão nenhum) pra
      `/login` antes mesmo de chegar no endpoint. A autenticação de quem
      pode chamar essa rota passa a ser inteiramente o `CRON_SECRET`, não
      mais a sessão do Supabase.
    - **`CRON_SECRET` gerado e gravado** em `.env.local`/`.env.local.cloud`
      (valor aleatório de 32 bytes) — **ainda precisa ser adicionado
      manualmente nas variáveis de ambiente do projeto na Vercel**
      (Settings → Environment Variables → Production, e Redeploy depois),
      do contrário o cron sempre vai falhar com 401 em produção (o app
      local/testes continuam funcionando normalmente sem isso, já que só
      afeta esse endpoint específico).
    - **Os três botões "Sincronizar com a Stays" viraram "Forçar
      sincronização com a Stays"**: agora chamam as três Server Actions
      com `{ force: true }` (novo parâmetro `SyncOptions` em
      `src/lib/actions/stays-sync.ts`) — passam a **ignorar**
      `stays_locked` em vez de respeitá-lo, sobrescrevendo qualquer edição
      manual do admin com os dados atuais da Stays. Cada botão tem um
      `confirm()` explicando isso antes de executar (mesmo padrão já usado
      pelo `DeleteButton` de Chegadas & Saídas). **O que `force` nunca
      ignora**: um serviço do Planejamento Diário já reivindicado
      (`assigned_to` preenchido) ou fora do status `pendente` — isso é
      trabalho em curso de uma camareira, não a "preferência de edição do
      admin" que o botão força; continua protegido em qualquer cenário.
    - **Os 4 campos de contagem por tamanho de mesa ganharam sincronização
      e tela** (pendência apontada na Parte 13): `syncStaysBreakfastTables`
      agora também calcula, a partir do mesmo resultado do algoritmo de
      distribuição, quantas mesas ficaram com exatamente 1/2/3 hóspedes e
      quantos hóspedes têm na Mesa 07 (`tableNumber`, exportada de
      `derive-breakfast.ts`, identifica a Mesa 07 pelo rótulo), e grava em
      `daily_breakfast_settings` respeitando o `stays_locked` da própria
      linha de configurações do dia. Nova Server Action
      `setBreakfastTableCounts` (`src/lib/actions/tables.ts`) grava a
      edição manual do admin, marcando `stays_locked = true` — diferente
      de `setBreakfastDaySettings` (total de mesas + observação do dia),
      que nunca toca esse campo, pois nenhum dos dois vem da Stays. Na UI
      (`guests-admin-panel.tsx`), os 4 campos aparecem exatamente na
      ordem pedida: logo abaixo de "Total de mesas", logo acima de
      "Observação do dia". Na tela da camareira (`(camareira)/mesas/page.tsx`),
      aparecem só leitura, na mesma posição.
    - **Testado localmente**: sincronização forçada sobre um valor travado
      manualmente (`stays_locked = true` + valor divergente gravado direto
      no banco) confirmou que uma chamada sem `force` preserva o valor
      travado, e a mesma chamada com `force: true` sobrescreve com o valor
      correto e destrava a linha (`stays_locked` volta a `false`) — mesmo
      truque de rota de API temporária já usado nas partes anteriores,
      removida depois do teste. O endpoint de cron também foi testado
      diretamente (401 sem `Authorization`/com valor errado, 200 com o
      `CRON_SECRET` certo, sincronizando as três telas numa só chamada).
22. **Parte 15 — "Lápides" de exclusão: apagar sem perder a regra de
    preferência** (17/09/2026, feita direto em `main`, pós parte 14):
    corrige de vez as duas limitações que a Parte 13 tinha documentado
    como aceitas conscientemente — o admin pode apagar (Planejamento
    Diário: "Sem trabalho"; Mesas do Café: remover suíte de uma mesa sem
    realocar) e essa decisão passa a obedecer a regra de preferência do
    PRD (seção 1) mesmo sem sobrar nenhuma linha viva pra carregar um
    `stays_locked`.
    - **O problema de fundo**: `stays_locked` é uma coluna *dentro* da
      linha que o admin editou. Quando a edição do admin é "apagar a
      linha" (não "mudar um valor"), não sobra onde gravar a preferência
      — a próxima sincronização via cron ou o botão "Forçar sincronização"
      recriava a linha do zero, como se o admin nunca tivesse decidido
      nada.
    - **Solução: duas tabelas "lápide"** (migration
      `032_admin_exclusion_tombstones.sql`), cada uma só com
      `(date, room_id)` como chave primária — não guardam mais nada além
      de quem/quando excluiu, só precisam **existir** pra a sincronização
      saber que aquela suíte/dia foi excluída de propósito:
      `daily_room_task_exclusions` (Planejamento Diário) e
      `daily_breakfast_room_exclusions` (Mesas do Café). RLS: qualquer
      autenticado lê, só admin grava/apaga (mesmo padrão de sempre) — só
      insert/delete, nunca update, porque não há campo pra mudar.
    - **`setRoomTask(date, roomId, null)`** ("Sem trabalho" escolhido no
      Planejamento Diário, `src/lib/actions/planning.ts`): além de apagar
      a linha de `daily_room_tasks` como já fazia, agora também grava uma
      lápide em `daily_room_task_exclusions`. Escolher um tipo de trabalho
      de verdade depois **remove** a lápide (o admin não quer mais excluir
      essa suíte).
    - **`removeTableRoomAssignment(date, roomId)`** (botão "×" nas
      Mesas do Café, `src/lib/actions/tables.ts`): mesma ideia — apaga a
      linha de `daily_breakfast_room_assignments` e grava uma lápide em
      `daily_breakfast_room_exclusions`. `setTableRoomAssignment`
      (escolher/mover a suíte pra uma mesa) remove a lápide, se houver.
    - **`syncStaysPlanning`/`syncStaysBreakfastTables`** (`stays-sync.ts`):
      antes de criar uma tarefa/alocar uma suíte, checam se existe lápide
      pra aquela suíte/dia — se existir e não for `force`, pulam (conta
      como `skipped`, igual a um `stays_locked`). Com `force: true`, a
      lápide é ignorada **e apagada** assim que uma tarefa/alocação de
      verdade é criada no lugar — decisão confirmada explicitamente com o
      proprietário: "forçar" significa "ignore toda a minha preferência,
      confie 100% na Stays agora", incluindo as exclusões, não só o
      `stays_locked` comum. Sem `force`, uma lápide nunca é tocada.
    - **Testado localmente**: lápide gravada manualmente pra uma suíte com
      reserva ativa amanhã — sincronização normal preservou a exclusão
      (nenhuma tarefa/alocação criada); a mesma chamada com `force: true`
      criou a tarefa/alocação de verdade e apagou a lápide correspondente.
      Mesmo truque de rota de API temporária das partes anteriores,
      removida depois do teste.
23. **Parte 16 — Os 4 campos de contagem de mesas viraram calculados, não
    sincronizados** (17/09/2026, feita direto em `main`, pós parte 15):
    revisão de decisão pedida pelo proprietário depois de ver a Parte 14
    em produção — os quatro campos (quantidade de mesas de 1/2/3 hóspedes,
    hóspedes na Mesa 07) eram gravados em `daily_breakfast_settings` só
    quando o admin clicava "Forçar sincronização" ou os editava manualmente,
    o que os deixava desatualizados sempre que uma suíte era realocada
    entre mesas sem passar por ali. Solução mais simples: eliminar a
    persistência inteira e **calcular na hora**, sempre, a partir de
    `daily_breakfast_room_assignments` — a fonte de verdade já existente.
    - **`computeTableSizeCounts`** (nova função pura em
      `src/lib/stays/derive-breakfast.ts`, ao lado de `assignRoomsToTables`
      /`tableNumber`, que ela reaproveita): recebe as alocações do dia +
      as mesas ativas, devolve os 4 números. Chamada tanto por
      `guests-admin-panel.tsx` (admin, dentro de `GuestCountEditor`) quanto
      por `(camareira)/mesas/page.tsx` (`DaySettingsInfo`) — os dois já
      tinham `assignments`/`tables` disponíveis, não precisou de fetch novo.
    - **Os 4 campos viraram somente leitura nas duas telas** (antes eram
      editáveis pelo admin) — não faz sentido editar manualmente um valor
      que é sempre recalculado a partir de outra fonte.
    - **Removido**: a Server Action `setBreakfastTableCounts`
      (`src/lib/actions/tables.ts`), o bloco de `syncStaysBreakfastTables`
      que gravava esses 4 campos em `daily_breakfast_settings` (a soma por
      mesa pra `daily_breakfast.guest_count` continua existindo, só o
      detalhamento por tamanho é que não persiste mais), e as próprias
      colunas do banco (`tables_1_guest`/`tables_2_guest`/`tables_3_guest`/
      `guests_table_07`/`stays_locked` de `daily_breakfast_settings` —
      migration `033_drop_unused_breakfast_settings_columns.sql`; nunca
      chegaram a ser editadas de verdade por um admin, só por código de
      sincronização já removido, então descartar foi seguro).
    - **Também removida, a pedido**: a linha "Total de mesas ocupadas ·
      Total de hóspedes" que aparecia no fim do `GuestCountEditor` (tela do
      admin), logo antes dos cards "Mesas · hoje/amanhã" — considerada
      redundante depois que os 4 campos de contagem já mostram esse
      detalhamento de forma mais útil.
24. **Parte 17 — "Total de mesas" também virou calculado** (17/09/2026,
    feita direto em `main`, pós parte 16): extensão direta da Parte 16,
    pedida pelo proprietário ao notar que "Total de mesas" — até então um
    seletor manual (0 até o total de mesas ativas) — deveria significar a
    mesma coisa que "Total de mesas ocupadas" já significava (quantas
    mesas precisam ser postas pro café, dado quem está hospedado): por
    exemplo, 1 suíte de 1 hóspede + 5 suítes de 2 hóspedes = 6 mesas.
    - **`computeTableSizeCounts`** (`src/lib/stays/derive-breakfast.ts`)
      ganhou um quinto campo, `totalOccupiedTables`: conta quantas mesas
      têm pelo menos 1 hóspede somado entre as suítes alocadas nelas —
      não é só a soma dos outros quatro contadores (que só cobrem mesas de
      exatamente 1/2/3 hóspedes), cobre também mesas com mais de 3 (ex.:
      Mesa 7 com duas suítes de 3 hóspedes cada, 6 no total).
    - **O seletor manual de "Total de mesas" saiu da tela do admin**
      (`guests-admin-panel.tsx`) — agora é só mais uma linha somente
      leitura, junto dos outros 4 campos, todas na mesma ordem do PRD.
    - **`daily_breakfast_settings` perdeu a coluna `total_tables`**
      (migration `034_drop_total_tables_column.sql`) — a tabela agora só
      guarda `date`/`notes`/`updated_at` (observação do dia, o único campo
      que sobrou nela). `setBreakfastDaySettings` foi renomeada pra
      `setBreakfastDayNotes(date, notes)`, já que não recebe mais
      `totalTables` como parâmetro.
25. **Parte 18 — Tela "Questões e Respostas" para o admin** (17/09/2026,
    feita direto em `main`, pós parte 17): pedida porque quem vai operar o
    app no dia a dia não é necessariamente quem participou de construí-lo
    — é um guia de referência, em linguagem simples (sem jargão técnico),
    explicando as 10 funcionalidades mais importantes pra quem supervisiona
    o sistema, em formato de perguntas e respostas.
    - **Rota nova**: `src/app/(admin)/questoes-respostas/page.tsx`, um
      componente só de conteúdo estático (sem busca no banco) — um
      `Accordion` com 10 itens. Adicionada ao menu principal do admin
      (`src/components/shared/app-sidebar.tsx`) logo depois de "Histórico",
      e ao `adminOnlyPrefixes` do proxy (`src/lib/supabase/middleware.ts`)
      pra ficar restrita ao papel admin.
    - **Conteúdo**: começa pela integração com a Stays (como funciona a
      sincronização automática diária, o botão "Forçar sincronização" e o
      que acontece ao editar manualmente um campo sincronizado, com
      exemplos, terminando na lista completa dos campos sincronizados e
      editáveis) e segue com mais 9 tópicos (Planejamento Diário, Chegadas
      & Saídas, Mesas do Café, Bar e Frigobar/Comandas, Ocorrências de
      Manutenção, Manutenção Preventiva, Usuários, Resumo Executivo e
      Histórico) — sempre em linguagem não técnica, com exemplos práticos.
    - **Manutenção futura**: como é conteúdo escrito à mão (não gerado a
      partir do código), sempre que uma parte futura mudar uma dessas 10
      funcionalidades de um jeito que o admin perceberia, vale revisar essa
      página também — ela pode ficar desatualizada silenciosamente, ao
      contrário do resto do app.
26. **Parte 19 — Camareira só vê "hoje" em Mesas do café/Chegadas & saídas,
    e ajuste de layout dos cards de "Minhas suítes"** (17/09/2026, feita
    direto em `main`, pós parte 18):
    - **`(camareira)/mesas/page.tsx` e `(camareira)/chegadas-saidas/page.tsx`
      perderam as abas "Hoje"/"Amanhã"** — a camareira só precisa do dia
      corrente pra essas duas telas (o admin continua vendo os dois dias
      nas telas de gerenciamento, `mesas/gerenciar` e
      `chegadas-saidas/gerenciar`, sem mudança nenhuma ali). As páginas
      buscam só os dados de hoje agora, sem o segundo conjunto de queries
      pra amanhã.
    - **Correção de layout nos cards de "Disponíveis para escolher"**
      (`(camareira)/tarefas/tasks-board.tsx`, `AvailableTaskCard`): antes,
      o nome da suíte, o tipo de serviço e os botões "Cancelar"/"Escolher"
      disputavam a mesma linha, e num card estreito (celular) isso
      quebrava de forma feia — texto sobreposto, número da suíte pulando
      de linha. Reestruturado em duas linhas fixas: a primeira só com
      ícone + "Suíte N" (com `whitespace-nowrap`, nunca quebra) + os
      botões; a segunda, abaixo e alinhada com o nome da suíte, com o tipo
      de serviço (e a data, nos cards de "Serviços anteriores"). O botão
      "Escolher" ficou mais estreito: o ícone da mãozinha agora fica
      empilhado *acima* da palavra "Escolher" (`flex-col`), em vez de lado
      a lado, sobrando mais espaço horizontal pro nome da suíte.
      **Ajuste fino no mesmo card, ainda no mesmo dia**: essa primeira
      correção não foi suficiente em telas bem estreitas (o nome da suíte
      ainda sobrepunha o botão "Cancelar") — o ícone circular de cama
      (`BedDouble`) foi removido do card, com o nome da suíte ("Suíte N",
      agora com `truncate` de verdade — corta com reticências em vez de
      vazar por cima do vizinho) ocupando esse espaço; o botão "Cancelar"
      passou a ter exatamente o mesmo formato empilhado do "Escolher" (um
      X no lugar da mãozinha); e o separador "·" entre o tipo de serviço e
      a data (nos cards de "Serviços anteriores") foi removido — ficou só
      um espaço entre os dois.
27. **Parte 20 — Cores de mesa ocupada/vaga invertidas, com receita própria
    por tema** (17/09/2026, feita direto em `main`, pós parte 19): pedido
    do proprietário pra inverter qual estado (ocupada/vaga) recebe a cor de
    destaque, com uma combinação diferente pra cada um dos 3 temas —
    diferente de tudo que existia até aqui no app, que só distinguia "claro"
    de "escuro" (os dois temas escuros sempre usavam exatamente as mesmas
    cores entre si).
    - **Duas variantes novas do Tailwind, em `src/app/globals.css`**:
      `theme-bordo` (`&:is(.dark *)`) e `theme-blue` (`&:is(.dark-blue *)`)
      — ao lado da já existente `dark` (que continua cobrindo os dois temas
      escuros juntos, `&:is(.dark *, .dark-blue *)`, usada em todo o
      resto do app). Como o tema é uma classe única aplicada no `<html>`
      pelo `next-themes` (`light`/`dark`/`dark-blue`, nunca duas ao mesmo
      tempo), essas duas variantes nunca conflitam entre si — só precisam
      ser usadas juntas quando um componente, como o layout de mesas, quer
      cores diferentes entre os dois escuros.
    - **`table-layout-canvas.tsx`**: mesa ocupada agora é a que recebe a
      cor de destaque (antes era o contrário — "tonalidade mais clara
      possível", pedido original da Parte 12):
      - Claro: ocupada = azul sólido (`bg-secondary`) + fonte clara; vaga =
        azul bem clarinho (`bg-secondary/30`) + fonte escura.
      - Escuro azul: ocupada = um azul mais escuro que o fundo da tela
        (`#262D45` vs. `--background: #3B4564`) + fonte clara; vaga = um
        azul só um pouco mais claro que o fundo (`#4C577A`) + fonte clara
        (nunca chega a clarear o bastante pra precisar de fonte escura —
        pedido explícito do proprietário pra não usar fundo claro aqui).
      - Escuro bordô: ocupada = um bordô bem mais escuro que o fundo
        (`#2A0D10` vs. `--background: #5A2025`) + fonte clara; vaga = um
        bordô bem mais claro que o fundo, quase rosado (`#E6C6C8`) + fonte
        escura (`#5A2025`, a própria cor bordô do tema, reaproveitada como
        texto por já ter bom contraste ali).
    - **Verificado direto no CSS gerado** (não só que o build passou): o
      seletor `.theme-bordo\:bg-\[\#2A0D10\]:is(.dark *)` saiu exatamente
      como esperado, com a mesma "forma"/especificidade do `dark:` que já
      funcionava — evitou depender só de "o build não quebrou" pra validar
      uma técnica de CSS nova no projeto.
28. **Parte 21 — Aba "Hoje" sempre como padrão, e ajustes de layout
    (posição do seletor Hoje/Amanhã, botão "+ Nova chegada")** (17/09/2026,
    feita direto em `main`, pós parte 20):
    - **Planejamento Diário e Chegadas & Saídas passaram a default "Hoje"**
      (`planejamento/page.tsx`, `chegadas-saidas/gerenciar/page.tsx`):
      antes, na ausência do parâmetro `?date=` na URL, essas duas telas
      caíam em `tomorrowKey()` — ou seja, o padrão de fato era "Amanhã",
      contradizendo o que o próprio `PRD_regrasdenegocio.md` seção 1 já
      dizia ("o padrão é sempre a aba Hoje"). Corrigido invertendo a
      lógica: agora só mostra "Amanhã" quando `sp.date === "amanha"`
      explicitamente; qualquer outra coisa (inclusive ausência do
      parâmetro) cai em "Hoje". Como a URL não carrega esse parâmetro ao
      navegar por um link do menu, sair da tela e voltar já mostra "Hoje"
      de novo naturalmente.
    - **Mesas do Café já defaultava "Hoje" corretamente** — usa um
      `<Tabs defaultValue="hoje">` do lado do cliente, sem depender de
      parâmetro de URL nenhum, então já reiniciava em "Hoje" a cada vez
      que a tela era carregada. PRD seção 1 tinha uma exceção documentada
      dizendo que essa tela devia default pra "Amanhã" — removida agora
      (a pedido do proprietário, pra ficar igual às outras duas telas).
    - **Seletor "Hoje/Amanhã" movido pra baixo do botão "Forçar
      sincronização com a Stays"** nas duas telas acima — antes ficavam
      lado a lado na mesma linha do cabeçalho, empilhados agora
      (`flex-col items-end` no lugar de `flex items-center`).
    - **Botão "+ Nova chegada"/"+ Nova saída" cortando na borda do card no
      celular** (`arrivals-departures-panel.tsx`): o cabeçalho do card
      (`CardHeader`) não deixava o título e o botão quebrarem linha
      quando não cabiam lado a lado — adicionado `flex-wrap` (+ `gap-2`
      no lugar do `gap-1` implícito) nos dois `CardHeader` (Chegadas e
      Saídas), deixando o botão cair pra uma segunda linha em telas
      estreitas em vez de ficar espremido/cortado.
29. **Parte 22 — Duração de serviço: Início/Término no Resumo Executivo e
    Duração média no Histórico** (17/09/2026, feita direto em `main`, pós
    parte 21):
    - Nova coluna `daily_room_tasks.claimed_at` (migration
      `035_daily_room_tasks_claimed_at.sql`): grava o momento em que a
      camareira reivindica um serviço (clique em "Escolher") — diferente
      de `started_at` (já existente, grava o primeiro toque num item do
      checklist). `claimTask` (`src/lib/actions/tasks.ts`) passou a
      gravar esse timestamp junto com `assigned_to`.
    - Card "Serviços dos últimos 7 dias" (Resumo Executivo) ganhou colunas
      Início/Término/Duração (Duração = Término − Início, só hora:minuto,
      já que a data aparece em outra coluna) — `src/app/(admin)/dashboard/
      service-log-table.tsx`. Linhas de serviço **cancelado** saíram da
      lista, que agora mostra só concluídos.
    - Histórico > Por camareira ganhou "Duração média" (mesma fórmula,
      agregada por camareira).
    - Serviços concluídos antes de `claimed_at` existir (sem valor nessa
      coluna) usam `started_at` como aproximação de início, tanto na
      exibição quanto no cálculo de duração/média — pra não ficarem com
      "—" indefinidamente; serviços novos sempre têm `claimed_at` real.
    - Helpers `formatDurationPt`/`durationMinutes`/`formatMinutesPt` em
      `src/lib/date.ts`.
30. **Parte 23 — Correção da sincronização perdendo saídas cujo check-out é
    exatamente hoje** (19/09/2026, feita direto em `main`, pós parte 22):
    - **Bug real descoberto em produção**: a Stays só considera uma
      reserva "incluída" (`dateType=included`) num intervalo consultado se
      pelo menos uma noite dela começa dentro desse intervalo — uma
      reserva com check-out hoje não tem nenhuma noite começando hoje,
      então a API nunca a devolvia quando a sincronização buscava a partir
      de `from=hoje`. Isso fazia a suíte sumir do Planejamento Diário
      (virava "Sem trabalho" incorretamente), da lista de Saídas em
      Chegadas & Saídas, e da alocação de mesas do café (hóspede que sai
      hoje ainda toma café antes de partir).
    - Corrigido nas três sincronizações (`syncStaysPlanning`,
      `syncStaysArrivalsDepartures`, `syncStaysBreakfastTables`, em
      `src/lib/actions/stays-sync.ts`) buscando reservas a partir de
      **ontem**, não de hoje — não foi preciso alargar o lado de "amanhã",
      já que um check-in em amanhã sempre tem a primeira noite dele
      começando em amanhã. `resolveGuestCountForAssignment`
      (`src/lib/actions/tables.ts`, Parte 26/27) já buscava a partir de
      ontem por esse mesmo motivo, documentado ali antes até de o bug ser
      corrigido nas sincronizações.
    - Verificado direto contra a API real da Stays antes da correção, e
      testado localmente depois.
31. **Parte 24 — Regras finas de alocação de mesas, consumo/ocorrências no
    detalhe do admin, e cancelar escolha de suíte** (19/09/2026, feita
    direto em `main`, pós parte 23 — três mudanças não relacionadas entre
    si, pedidas pelo proprietário na mesma leva):
    - **Mesas do café**: refinamento do algoritmo de distribuição
      (`assignRoomsToTables`, `src/lib/stays/derive-breakfast.ts`) —
      suítes 10 e 11, quando ocupadas, têm preferência pelas Mesas 5 e 9
      (mais perto da vista do mar); na ausência delas, a preferência passa
      a ser de uma suíte de 1 hóspede. Mesa 7 passa a ser a **única** mesa
      que pode reunir mais de uma suíte — todas as outras ficam
      reservadas inteiras pra uma única suíte (mesmo que sobre
      capacidade), evitando juntar duas suítes de 1 hóspede numa mesma
      mesa normal; só em superlotação real (mais suítes do que mesas
      comportam) esse limite é quebrado, e só na Mesa 7. Verificado com
      casos sintéticos e testado contra dados reais antes de integrar.
    - **Resumo Executivo > detalhe de um serviço concluído**
      (`/dashboard/tarefas/[taskId]`): passou a mostrar o consumo de
      frigobar/bar da suíte (retrato da conta vigente naquele dia, mesmo
      formato da tela "Consumo por quartos") — **reverte a decisão
      explícita da Parte 10**, que tinha deixado essa seção de fora de
      propósito porque o frigobar é por conta corrente, não por
      tarefa/dia, e mostrar "o frigobar de hoje" rotulado como "o que a
      camareira preencheu naquele dia" seria dado errado sempre que a
      conta já tivesse girado. Essa ressalva continua valendo tecnicamente
      (o consumo mostrado é sempre o da conta **atual**, não um retrato
      congelado do dia do serviço) — o proprietário pediu a mudança
      ciente disso. A tela também passou a deixar explícito quando não há
      nenhuma ocorrência de manutenção ou observação registrada (antes a
      seção simplesmente não aparecia).
    - **Cancelar escolha de suíte**: a camareira pode cancelar a própria
      escolha de uma suíte já reivindicada, antes de finalizar
      (`cancelClaim`/`cancel_own_claimed_task`, migration
      `036_cancel_own_claimed_task.sql`, função `security definer`
      seguindo o padrão já estabelecido): o serviço volta pra lista de
      disponíveis, e tudo que tinha sido preenchido nessa tentativa
      (itens do checklist marcados, ocorrências, observação) é apagado —
      como se a suíte nunca tivesse sido escolhida. Diferente de
      `cancel_daily_room_task` (Parte 10, migration 028), que só cancela
      um serviço **pendente** de dia anterior, ainda não reivindicado por
      ninguém.
32. **Parte 25 — Lançamento de frigobar sempre aditivo** (20/09/2026, feita
    direto em `main`, pós parte 24 — duas iterações no mesmo dia, a
    segunda substituindo o modelo da primeira a pedido do proprietário):
    - **Primeira tentativa**: contas ainda abertas ganharam um seletor
      "Houve consumo no último dia?" — ao marcar "sim", apareciam os
      mesmos steppers já usados na conta reaberta.
    - **Redesenhada no mesmo dia**, a pedido explícito do proprietário
      ("vamos abandonar essa ideia de consumo do último dia... renomeando
      a seleção para 'Lançar consumo adicional'"). Modelo final, em
      `src/app/(camareira)/bar-piscina/consumo-quartos-panel.tsx`: com a
      conta **aberta**, a camareira pode ligar "Lançar consumo adicional"
      — nasce sempre desligado, não reflete consumo pré-existente — pra
      somar mais alguma coisa antes de fechar a conta pela primeira vez.
      Com a conta **reaberta** (pra corrigir algo), a edição já fica
      sempre disponível e **soma por padrão** ao que já existe; só
      virando explicitamente "zerar e lançar tudo novamente" (com
      `confirm()`, já que apaga o consumo lançado) é que a base zera pra
      recomeçar do zero. Essa escolha nunca é persistida — cada novo
      ciclo fechar → reabrir volta sempre ao padrão aditivo.
    - Implementado com um par `baseQty`/`additionalQty`: o stepper mostra
      só o delta sendo adicionado agora (autônomo, sempre começa em
      zero); o valor salvo em cada clique é sempre `base + delta`. Reset
      do modo "integral" ao detectar uma reabertura de verdade via o
      padrão já usado no projeto de "ajustar estado durante a
      renderização" (sem `useEffect`).
33. **Parte 26 — Alocação de suítes por mesa direto no layout, e
    sincronização não-forçada sob demanda** (20/09/2026, feita direto em
    `main`, pós parte 25):
    - **Mesas do café (admin)**: clicar numa mesa no layout "Mesas ·
      hoje/amanhã" abre `TableAssignmentDialog`
      (`src/app/(admin)/mesas/gerenciar/table-assignment-dialog.tsx`) com
      as suítes alocadas ali (adicionar/remover) — substitui os antigos
      seletores dentro de cada card de mesa, que foram removidos (o
      componente `TableRoomAssignments` da Parte 12 não existe mais). O
      sistema rejeita lançar mais hóspedes do que a mesa comporta.
    - Mesas com alguma suíte alocada manualmente pelo admin
      (`stays_locked`) ficam sempre em amarelo claro com letra escura no
      layout (`editedTableIds`, `table-layout-canvas.tsx`), sobrepondo a
      cor normal de ocupada/vaga do tema — só na visão do admin; a
      camareira nunca vê esse destaque (não recebe a prop
      `editedTableIds`), então não distingue mesa editada de mesa alocada
      pelo sistema.
    - Planejamento Diário, Chegadas & Saídas e Mesas do Café ganharam um
      segundo botão de sincronização, **"Sincronizar agora (preserva
      edições)"**: roda a sincronização com a Stays imediatamente (sem
      esperar o cron do dia), mas nunca sobrescreve nada que o admin já
      editou hoje/amanhã — só preenche o que ainda está do jeito que a
      Stays sugere. Complementa (não substitui) o botão "Forçar
      sincronização", que continua ignorando as edições de propósito.
      Ambos chamam a mesma Server Action, só mudando `{ force: true/false
      }`.
34. **Parte 27 — Comissão por suíte elegível ao café, não por mesa, com
    congelamento histórico** (20/09/2026, feita direto em `main`, pós
    parte 26 — quatro iterações na mesma leva, cada uma corrigindo um
    defeito de design da anterior):
    - **Decisão de fundo, pedida explicitamente pelo proprietário**: a
      comissão do dia deixou de depender de quantos hóspedes o admin
      digitava por mesa (sinal indireto de "mesa ocupada") e passou a ser
      puramente "quantidade de suítes elegíveis pro café da manhã" (mesma
      regra já usada pra decidir quais suítes ocupar nas mesas:
      `checkInDate < data <= checkOutDate`) × "Valor da comissão por café
      servido" (campo renomeado de "por mesa"). O diálogo de suítes por
      mesa (Parte 26) perdeu o campo de digitar quantidade de hóspedes —
      a quantidade agora é sempre resolvida no servidor
      (`resolveGuestCountForAssignment`, `src/lib/actions/tables.ts`):
      reaproveita o valor já conhecido se a suíte só está sendo movida,
      ou busca a reserva vigente na Stays se for alocação nova.
    - **Primeira versão**: comissão calculada a partir de
      `daily_breakfast_room_assignments` (quantas suítes foram de fato
      alocadas a alguma mesa). **Corrigida logo em seguida**: essa
      contagem podia ficar errada em caso de superlotação real ou de uma
      suíte excluída por lápide — nenhuma das duas situações deveria
      afetar a comissão, já que a suíte continua elegível mesmo sem estar
      sentada em mesa nenhuma. A contagem definitiva
      (`eligible_suites_count`) passou a ser gravada em
      `daily_breakfast_settings` a cada sincronização (automática ou
      forçada), independente de alocação de mesa — junto com o valor de
      comissão vigente naquele momento (`commission_value_snapshot`,
      também em `daily_breakfast_settings`; a coluna equivalente que
      tinha sido criada em `daily_breakfast_room_assignments` na versão
      anterior foi removida). "Hóspedes café" (estatística separada, não
      usada no cálculo) continua somando os hóspedes reais por suíte
      alocada.
    - **Congelamento histórico**: o Histórico usa o
      `commission_value_snapshot` gravado no dia da sincronização pra
      qualquer mês que não seja o corrente — mudar o valor da comissão
      hoje nunca altera meses já fechados. O mês corrente (e o Resumo
      Executivo, que só mostra o mês corrente) sempre usa o valor atual
      do campo.
    - **Fallback pra não zerar o passado**: `eligible_suites_count` virou
      anulável — `null` significa "essa data nunca foi sincronizada sob a
      regra nova" (distinto de `0`, que só passou a significar
      "sincronizada e confirmada zero suítes elegíveis" depois da
      migration `039_eligible_suites_nullable_fallback.sql`). Resumo
      Executivo e Histórico caem pra regra antiga (contagem de
      `daily_breakfast_room_assignments` × valor atual da comissão)
      sempre que `eligible_suites_count` for nulo pra uma data. **Essa
      foi a origem da prática já registrada em "Convenções e decisões
      importantes" abaixo — ver essa seção pro texto completo da regra,
      pedida explicitamente pelo proprietário**: uma mudança de regra de
      cálculo nunca deve zerar retroativamente um valor que já tinha sido
      calculado antes dela existir.
    - Migrations: `037_commission_snapshot_per_suite.sql` (criada e
      depois parcialmente revertida por
      `038_commission_by_eligible_suites.sql`, que moveu o retrato pra
      `daily_breakfast_settings`) e `039_eligible_suites_nullable_fallback.sql`.
35. **Parte 28 — Bugs reais pós-lançamento da Parte 26/27, e alocação de
    qualquer suíte em qualquer mesa** (20/09/2026, feita direto em `main`,
    pós parte 27 — todos corrigidos no mesmo dia em que o proprietário
    reportou os sintomas em produção):
    - **Bug real, causa raiz**: o upsert de `daily_breakfast_room_assignments`
      (dentro de `syncStaysBreakfastTables`) continuava gravando
      `commission_value_snapshot`, coluna que a migration `038` tinha
      removido dessa tabela (mudou pra `daily_breakfast_settings`, Parte
      27) — todo upsert de alocação suíte↔mesa vinha falhando
      silenciosamente desde então (o erro não era checado), fazendo uma
      suíte recém-computada pelo algoritmo sumir sem deixar rastro (linha
      antiga apagada, nova nunca gravada), enquanto o total de hóspedes
      por mesa (calculado à parte) saía certo — sintoma visível em
      produção: uma mesa mostrando "N hóspedes" sem nome de suíte
      nenhuma. Corrigido removendo o campo indevido e passando a checar o
      `error` desse upsert (e dos outros dois da mesma função) — falhas
      agora contam num contador `errors` devolvido pra tela, que avisa se
      algo falhar (`sync-stays-button.tsx`). **Reforça a lição já
      registrada em "Convenções e decisões importantes"**: mesmo uma
      função que já segue a prática de checar `.error` pode ter um call
      site específico esquecido — vale auditar todos os pontos de escrita
      de uma função sempre que uma coluna que ela grava for
      removida/renomeada por uma migration, não só assumir que a prática
      geral já cobre o caso.
    - **Segundo bug relacionado, mesma correção**: o algoritmo de
      distribuição (`assignRoomsToTables`) não sabia quais mesas já
      estavam ocupadas por suítes travadas (`stays_locked`), podendo
      tentar colocar uma suíte nova numa mesa normal (fora a Mesa 7) já
      travada com outra suíte. Corrigido com `tablesAvailableForAlgorithm`
      (`src/lib/actions/stays-sync.ts`): exclui do algoritmo qualquer
      mesa normal com alguma suíte travada, e reduz a capacidade efetiva
      da Mesa 7 (a única compartilhada) pelos hóspedes já travados nela.
    - **Terceiro bug, reportado separadamente pelo proprietário com
      print**: o seletor do diálogo de alocação (Parte 26) escondia
      qualquer suíte já alocada em **alguma** mesa naquele dia, não só na
      mesa aberta no momento — impedindo mover uma suíte de uma mesa pra
      outra pelo próprio diálogo (ela simplesmente não aparecia como
      opção). Corrigido: só as suítes já alocadas na mesa que está sendo
      editada ficam de fora; as demais aparecem, inclusive as que já
      estão em outra mesa (com a dica "(atualmente na Mesa X)"). Escolher
      uma suíte que está noutra mesa a move automaticamente (mesmo
      upsert por data+suíte de sempre) — a mesa de origem fica livre, sem
      nenhuma lápide/marca de "editada" criada ali; só a mesa de destino
      recebe o destaque de mesa editada.
    - **Quarto bug, mesmo dia**: depois de mover uma suíte, a mesa de
      origem continuava mostrando "N hóspedes" — resquício de um
      fallback antigo do layout de mesas (`guestCounts`, lido de
      `daily_breakfast.guest_count`, campo legado só atualizado pela
      sincronização, nunca pelas ações manuais do diálogo). Removido de
      vez: `TableLayoutCanvas` passou a derivar ocupação/hóspedes só de
      `tableRooms` (a alocação suíte↔mesa, sempre atualizada tanto por
      sincronização quanto por edição manual) — uma mesa sem nenhuma
      suíte alocada agora sempre aparece vazia. `daily_breakfast.guest_count`
      continua existindo no banco (ainda gravado pela sincronização), mas
      não é mais lido em lugar nenhum do código.
    - **Testado extensivamente**: sincronização não forçada, forçada, e
      não forçada de novo sobre o resultado limpo (zero erros nas três,
      suítes elegíveis corretamente alocadas, Mesa 7 dividindo suítes sem
      sobra de capacidade, nenhuma mesa normal com mais de uma suíte) —
      reproduzindo o cenário exato de produção no banco local. Mecanismo
      de mover suíte entre mesas verificado com um teste SQL direto. A
      sincronização por cron chama a mesma função sem `force`, então está
      sujeita às mesmas correções.
36. **Parte 29 — Atualização da tela "Questões e Respostas"** (20/09/2026,
    feita direto em `main`, pós parte 28): a tela
    `src/app/(admin)/questoes-respostas/page.tsx` (escrita na Parte 18,
    antes de boa parte do que mudou desde então) tinha ficado desatualizada
    em vários pontos — descrevia a comissão como "por mesa" (já era "por
    suíte elegível" desde a Parte 27), dizia que Mesas do Café abria por
    padrão em "Amanhã" (corrigido pra "Hoje" já na Parte 21, mas o texto
    nunca foi atualizado), descrevia mesa ocupada como "cor mais clara"
    (invertido desde a Parte 20) e "arrastar/reatribuir" suíte por mesa
    (virou um diálogo ao clicar na mesa, Parte 26), não mencionava o
    segundo botão "Sincronizar agora (preserva edições)" (Parte 26), a
    possibilidade de a camareira cancelar a própria escolha (Parte 24), o
    lançamento aditivo de frigobar (Parte 25), nem as colunas de
    Início/Término/Duração (Parte 22). Revisada por completo nesta leva
    pra bater com o estado atual do app. **Lição reforçada**: como o
    conteúdo dessa tela é escrito à mão (não gerado a partir do código),
    ela fica desatualizada silenciosamente sempre que uma parte muda algo
    que ela descreve; já havia um aviso nesse sentido desde a Parte 18,
    mas na prática passou despercebido por 11 partes seguidas — vale
    checar essa tela a cada parte futura que mexer numa das áreas que ela
    cobre, em vez de confiar em lembrar depois.
37. **Parte 30 — Comissão de 10% do bar por camareira, comanda
    "responsável" e numeração mensal** (21/09/2026, feita direto em
    `main`, pós parte 29):
    - **Comissão de 10% do bar por camareira** (nova, do zero):
      `getBarCommissionByCamareira`
      (`src/lib/actions/comandas.ts`) soma, por camareira, 10% do valor
      de cada comanda que ela lançou **originalmente** (`created_by` —
      coluna que já existia desde a Parte 05, nunca sobrescrita por
      edições posteriores; só `last_action_by` muda quando outra
      camareira edita) — mesmo que outra tenha editado a comanda depois,
      quem lançou é sempre quem recebe. Somada pelo **mês em que a
      comanda foi lançada** (`created_at`), não pela data em que a conta
      é paga (diferente do relatório geral de consumo em `poolbar.ts`,
      que soma por `paid_at`) — o objetivo é creditar a camareira no mês
      em que ela de fato atendeu, não em qualquer mês futuro que o
      hóspede resolver pagar. Comandas canceladas não entram.
    - Tela "Comanda" da camareira (`comandas-list.tsx`): "Última ação: X"
      virou "Responsável: X", mostrando `created_by_name` — a tela do
      admin (`comandas-list-panel.tsx`) já mostrava "Original" e "Última
      ação" lado a lado, sem mudança necessária ali.
    - Resumo Executivo ganhou uma tabela (`CamareiraBarCommissionTable`)
      com essa comissão por camareira, mês atual/anterior lado a lado, e
      o card "Comissão do mês" ganhou uma segunda linha "10% bar" com o
      total de todas as camareiras no mês corrente — a colocação exata
      dessas duas coisas na tela foi reorganizada logo depois, na Parte
      32.
    - **Numeração da comanda** ("Comanda #N"): deixou de ser por conta
      corrente do quarto (reiniciava toda vez que uma conta nova nascia,
      podendo repetir "#1" em várias suítes ao mesmo tempo) e passou a
      ser sequencial por **mês inteiro** (nova coluna `monthly_number`,
      migration `040_comanda_monthly_number.sql`), pela ordem de
      lançamento — atribuída uma única vez em `submit_comanda`, nunca
      recalculada numa edição (reflete a ordem de lançamento original,
      não o estado atual). A coluna antiga `sequence_number` (por conta)
      continua existindo, só não é mais exibida — ainda usada
      internamente por `edit_comanda` pra não colidir dentro de uma
      mesma conta. Migration faz o backfill das comandas já lançadas no
      mês corrente, na ordem de `created_at`; meses anteriores não são
      renumerados (nenhuma tela os exibe além da janela de 7 dias de
      "Comandas inativas", que nunca alcança um mês fechado).
    - **Testado**: simulação direta no banco local (comanda lançada por
      uma camareira e editada por outra — comissão continua indo pra
      quem lançou; comanda cancelada — corretamente excluída) e a query
      aninhada nova (`bar_comanda_items` → `bar_comandas` → `profiles`)
      verificada contra o `next dev` local antes de integrar.
38. **Parte 31 — Isenção da taxa de serviço de 10% por conta** (21/09/2026,
    feita direto em `main`, pós parte 30): a taxa de serviço de 10% sobre
    o bar da piscina não é uma cobrança obrigatória por lei — a camareira
    agora pode isentá-la numa conta específica.
    - Botão "Isentar taxa de serviço (10%)" ao lado do valor calculado,
      na tela "Consumo por quartos" da camareira (`consumo-quartos-panel.tsx`),
      com `confirm()` antes (afeta dinheiro e comissão da equipe). Nova
      coluna `room_bills.service_charge_waived` (migration
      `041_service_charge_waiver.sql`) + função `security definer`
      `set_room_bill_service_charge_waived`, seguindo o mesmo padrão de
      `close_room_bill`/`reopen_room_bill`/`pay_room_bill`. Permitida em
      qualquer status não pago; uma vez paga, a conta é histórico
      imutável como qualquer outro valor já congelado no projeto.
    - A isenção some com os 10% do total **daquela conta específica**
      (inclusive no recibo em PDF, que passou a mostrar "· isenta") e da
      comissão de quem lançou as comandas que a compõem — mas só das
      comandas dessa conta: nenhuma outra conta da mesma suíte (passada
      ou futura) nem nenhuma outra comanda da mesma camareira em
      qualquer outro quarto é afetada.
      `getBarCommissionByCamareira`/nova `getBarCommissionByCamareiraForPeriod`
      (pro Histórico) passaram a excluir comandas de contas isentas. As
      telas do admin (Consumo por Quartos, detalhe de tarefa em
      `checklist-detail.tsx`) mostram "· isenta" quando aplicável, sempre
      só leitura.
    - **Testado**: a query aninhada nova (comanda → conta → isenta)
      verificada contra o `next dev` local; simulação direta no banco
      confirmando que isentar uma conta zera a comissão só das comandas
      dela (uma segunda comanda da mesma camareira, em outra conta,
      permaneceu intacta).
39. **Parte 32 — Resumo Executivo reestruturado em 5 cards de consulta
    rápida + menu de seções** (21/09/2026, feita direto em `main`, pós
    parte 31; inclui o ajuste de alinhamento feito no mesmo dia como
    correção da própria leva):
    - **O Resumo Executivo virou um hub**: no topo, só os 5 cards de
      "Consulta rápida do mês corrente" (Suítes concluídas hoje, Suítes
      no café hoje, Comissão do mês, 10% bar total — separado num card
      próprio, antes cortava o valor por dividir espaço com "Comissão do
      mês" — e Ocorrências Manutenção hoje); abaixo, um menu (mesmo
      padrão de `/checklists`) que leva a telas novas, cada uma com
      `<BackLink>`: "Serviços nas suítes" (`/dashboard/servicos-suites`
      — cards de hoje/amanhã + serviços dos últimos 7 dias), "Consumo de
      frigobar" (`/dashboard/consumo-frigobar`), "Consumo de bar"
      (`/dashboard/consumo-bar`) e "Comissão de 10% do bar por
      camareira" (`/dashboard/comissao-bar`) — mais uma quinta tela,
      "Suítes vagas e limpas, disponíveis para alugar", adicionada logo
      em seguida na Parte 33.
    - **StatCard redesenhado** (`src/app/(admin)/dashboard/page.tsx`):
      ícone + título em negrito ("realçado") na mesma linha, valor
      abaixo numa fonte menor que o título mas em cor de destaque — bordô
      da marca no tema claro (`text-primary`), dourado nos dois temas
      escuros (`dark:text-[#E8B85C]`, já que a cor "primary" desses dois
      temas é quase branca, igual ao resto do texto, e não serviria de
      destaque sozinha). Correção de alinhamento no mesmo dia: o título
      mais comprido dos cinco ("Ocorrências Manutenção hoje") estourava a
      borda do card por faltar `min-w-0` no item flex (sem isso um item
      flex não encolhe abaixo do tamanho do próprio conteúdo), e usava
      `items-center` na linha ícone+título, que alinha o ícone ao centro
      do bloco de texto inteiro — como esse título quebra em mais linhas
      que os outros, o ícone descia mais que o dos demais cards,
      desalinhando os círculos entre si. Corrigido com `min-w-0 flex-1`
      no título e `items-start` no lugar de `items-center` (ícone sempre
      no topo, alinhado com os das outras cards independente de quantas
      linhas o título ocupar); valor também centralizado horizontalmente.
    - Removido o gráfico de barras "Totais do mês · N suítes · R$ X de
      comissão" (redundante com os cards) — `monthly-chart.tsx` excluído,
      sem mais nenhum uso.
    - `getPoolbarMonthlySummary` (`src/lib/actions/poolbar.ts`) passou a
      devolver petiscos e bebidas separados (`PoolbarSplitSummary`), só
      pro Resumo Executivo — `getPoolbarConsumptionForPeriod`, usada pelo
      Histórico, não foi pedida pra mudar e continua com o total único de
      sempre.
    - Histórico > "Por camareira" dividido em dois cards: "— serviços"
      (Arrumação/Saída com Chegada/Somente Saída/Somente Chegada/Troca/
      Total/Duração média) e "— ocorrências e comissão de bar"
      (Ocorrências Manutenção/Ocorrências resolvidas/Total 10% bar no
      período) — mesmo CSV de sempre, com todas as colunas juntas.
    - **Lição de teste nova**: verificado com uma sessão autenticada de
      verdade, não só o bypass de middleware usado até então (que só
      funciona pra rotas de API — uma página real dentro do route group
      `(admin)` tem sua própria checagem de sessão em `layout.tsx`, via
      `getCurrentProfile()`, independente do middleware, então bypassar
      só o middleware não é suficiente pra testar uma página de verdade
      sem login). A técnica: login via password grant direto contra o
      GoTrue local (`POST /auth/v1/token?grant_type=password`) pra pegar
      um `access_token`/`refresh_token` reais, monta-se o cookie que o
      `@supabase/ssr` espera (`sb-127-auth-token` no Supabase local,
      nome derivado do hostname da URL; valor = `"base64-" +
      base64url(JSON.stringify(sessão))`) e usa-se esse cookie no `curl`.
      Vale como técnica de teste padrão pra páginas admin daqui pra
      frente, mais forte que testar só via rota de API.
40. **Parte 33 — Nova tela "Suítes vagas e limpas, disponíveis para
    alugar"** (21/09/2026, feita direto em `main`, pós parte 32):
    `src/app/(admin)/dashboard/suites-disponiveis/page.tsx`, quinto item
    do menu do Resumo Executivo, logo após "Serviços nas suítes" — duas
    listas, Suítes limpas e Suítes sujas, das suítes sem hóspede previsto
    pra hoje à noite.
    - **Regra de negócio, discutida e ajustada com o proprietário antes
      de implementar** (a partir de uma proposta inicial dele, corrigida
      em duas rodadas de crítica — ver histórico da conversa pro
      raciocínio completo):
      - Suíte com serviço de hoje igual a Troca, Arrumação, Saída com
        Chegada ou Somente Chegada pressupõe hóspede essa noite →
        ocupada, fora das duas listas.
      - Suíte com serviço de hoje igual a Somente Saída → disponível;
        limpa se o serviço já estiver concluído, suja caso contrário.
        Sempre calculado **ao vivo**, sem nenhuma trava de horário — a
        proposta original do proprietário cogitava congelar a
        classificação às 15h (fim do turno típico das camareiras), mas
        isso foi descartado por criar risco real de overbooking: uma
        suíte que recebesse reserva nova depois desse horário
        continuaria marcada como "disponível" até o fim do dia.
      - Suíte sem nenhum serviço previsto hoje (já vaga) → disponível;
        pra saber se está limpa, olha só a **última tarefa registrada**
        pra ela, de **qualquer tipo**, entre os dias anteriores — limpa
        apenas se essa última tarefa for especificamente uma Somente
        Saída concluída, suja em qualquer outro caso (última tarefa de
        outro tipo, Somente Saída não concluída, ou nenhuma tarefa no
        histórico). Não basta achar uma Somente Saída concluída em algum
        dia do passado: se depois dela existe uma tarefa mais recente de
        qualquer outro tipo — inclusive uma Saída com Chegada, que a
        primeira versão desta regra incluía por engano no grupo de
        "sinais válidos de limpeza" — esse serviço mais antigo não
        garante mais nada sobre o estado atual da suíte, porque ela
        certamente foi ocupada de novo depois (uma Saída com Chegada
        implica hóspede naquela noite, então nunca pode legitimamente
        ser a última tarefa de uma suíte que hoje está vaga; se aparece
        como a mais recente no banco, é sinal de uma lacuna de dados, não
        de limpeza garantida).
    - **Testado**: 11 cenários controlados no banco local (um por suíte,
      cobrindo cada combinação da regra, incluindo os dois casos mais
      delicados — suíte cuja última tarefa registrada foi uma Saída com
      Chegada concluída, e suíte cuja tarefa mais recente é uma Arrumação
      pendente por cima de uma Somente Saída concluída mais antiga) —
      validado primeiro em SQL puro, depois confirmado batendo igual na
      tela real via sessão autenticada de verdade (mesma técnica da
      Parte 32).
41. **Parte 34 — Botões de sincronização com a Stays unificados no Resumo
    Executivo** (22/09/2026, feita direto em `main`, pós parte 33): os três
    pares de botão de sincronização (Planejamento Diário, Chegadas &
    Saídas, Mesas do Café — cada tela com "Forçar sincronização"/
    "Sincronizar agora") viraram um único par, `SyncStaysAllButton`
    (`src/app/(admin)/dashboard/sync-stays-all-button.tsx`), colocado no
    Resumo Executivo entre os 5 cards de "Consulta rápida" e o menu de
    seções — sem impedimento pra unificar, já que os três botões de cada
    tipo sempre tiveram exatamente o mesmo efeito (o cron diário, que já
    existia desde a Parte 14, sempre rodou as três sincronizações juntas
    também). Nova Server Action `syncStaysAll(options?)`
    (`src/lib/actions/stays-sync.ts`), que só chama, em sequência,
    `syncStaysPlanning`/`syncStaysArrivalsDepartures`/
    `syncStaysBreakfastTables` já existentes, repassando o mesmo `force`
    pras três — nenhuma lógica de sincronização nova, só a composição.
    Removidos os `sync-stays-button.tsx` e os botões duplicados das três
    telas individuais (Planejamento, Chegadas & Saídas, Mesas do Café), que
    passaram a não ter mais nenhum controle de sincronização próprio.
    Os nomes dos botões também mudaram, a pedido do proprietário: "Forçar
    sincronização com a Stays" → "Sincronização Stays Total - sobrescreve
    alterações inseridas pelo Admin"; "Sincronizar agora (preserva
    edições)" → "Sincronização Stays Parcial - preserva alterações
    inseridas pelo Admin".
42. **Parte 35 — Comissão de serviços nas suítes e no café: nota de
    qualidade por camareira e repartição do pote do café** (22/09/2026,
    feita direto em `main`, pós parte 34; análise crítica da proposta do
    proprietário discutida antes de implementar — ver histórico da
    conversa para o raciocínio completo): o app já tinha duas comissões
    diferentes pras camareiras — a antiga "Comissão do mês"/"comissão das
    camareiras" (café da manhã, calculada por suíte elegível × valor por
    café servido, sem nenhuma repartição individual até aqui) e a
    "Comissão de 10% do bar por camareira" (Parte 30). Esta parte deu à
    primeira um nome próprio, **"Comissão de serviços nas suítes e no
    café"**, e implementou a repartição dela entre as camareiras.
    - **Nota de qualidade do serviço**: nova coluna
      `profiles.service_quality_score` (migration
      `042_commission_score_and_statements.sql`) — um valor **único e
      contínuo por camareira** (não "por mês"), inteiro de 0 a 10, padrão
      5, editável pelo admin a qualquer momento via o mesmo componente
      `QuantityStepper` já usado em frigobar/comanda (que ganhou `min`/
      `max` opcionais nesta parte, mantendo compatibilidade com quem já
      usava só `value`/`onChange`).
    - **Fórmula de repartição** (`computeWeightedSuitesCafeCommission`,
      `src/lib/commission-math.ts` — função pura, sem I/O, separada de
      `src/lib/actions/commission.ts` porque um arquivo `"use server"` só
      pode exportar Server Actions assíncronas): o peso de cada camareira
      é a **média entre dois percentuais** — percentual dela na
      quantidade total de serviços concluídos no período (troca,
      arrumação, somente saída, somente chegada, saída com chegada, todas
      as camareiras somadas) e percentual da nota dela na soma de todas
      as notas. Como os dois percentuais somam 100% cada um, a média
      também soma 100% — o total distribuído bate exatamente com o pote,
      sem sobra nem falta, e sem dividir por zero (mês sem nenhum serviço
      ainda, ou notas todas zeradas, caem pra 0% em vez de travar).
    - **Duas visões temporais, resolvendo o descompasso identificado na
      análise crítica**: a proposta original do proprietário aplicava o
      percentual **congelado do mês passado** sobre o pote do **mês
      corrente** (ainda se formando) — períodos diferentes sobre o mesmo
      cálculo. Escolhida, entre as opções apresentadas, a alternativa que
      mantém sempre os dois do mesmo período: (1) uma **estimativa do mês
      corrente**, sempre ao vivo (percentual de serviços até hoje × pote
      do mês até hoje, ambos ainda se formando, recalculados a cada
      carregamento da tela) e (2) um **fechamento do mês passado**, sob
      demanda.
    - **Fechamento sob demanda, não automático por calendário**: botão
      "Calcular comissão do mês passado" (`calculatePreviousMonthCommissionStatement`,
      `src/lib/actions/commission.ts`) — ao clicar, captura a nota de cada
      camareira **exatamente como está naquele momento** e aplica sobre o
      percentual de serviços e o pote do mês passado inteiro, ambos já
      naturalmente estáveis (dados de um mês fechado não mudam mais, ao
      contrário da nota, que é editável a qualquer momento — só ela
      precisa ser capturada). O resultado é gravado em
      `commission_statements` (uma linha por camareira por mês,
      `unique(month, camareira_id)`); clicar de novo apaga e regrava as
      linhas daquele mês (útil depois de corrigir alguma nota). A
      comissão de bar do mesmo mês **não** é gravada nessa tabela — é
      sempre recalculada ao vivo a partir de `bar_comanda_items`
      (`getBarCommissionByCamareiraForPeriod`, já existente desde a Parte
      30), por já ser igualmente estável pra um mês fechado.
    - **Demonstrativo em PDF e por e-mail**: `src/lib/commission-statement-pdf.tsx`
      (mesmo padrão `@react-pdf/renderer` do recibo de conta, Parte 06) +
      rota `/api/dashboard/commission-statement` (admin-only, mesmo padrão
      de checagem de papel da rota do recibo) geram, sob demanda, uma
      tabela por camareira com as duas comissões (Suítes e Café, Bar) e o
      total, mais uma linha de total geral — sempre a partir do último
      demonstrativo calculado do mês passado, nunca recalculado na hora
      de baixar/enviar (garante que o PDF reflita exatamente o que foi
      "fechado" no clique). `sendCommissionStatementEmail` reaproveita o
      mesmo e-mail e o mesmo remetente Resend já usados pro recibo de
      conta — mas, diferente daquele envio (que é "melhor esforço"
      silencioso), aqui é uma ação explícita do admin com resultado
      sempre mostrado por toast.
    - **"Comissão do mês" saiu de `/mesas/gerenciar` e virou parte de
      `/dashboard/comissoes`**: a tela "Comissão de 10% do bar por
      camareira" foi renomeada **"Comissões das camareiras"** (rota
      renomeada de `/dashboard/comissao-bar` pra `/dashboard/comissoes`)
      e passou a ter duas seções — a tabela de bar que já existia, e um
      novo card "Comissão de serviços nas suítes e no café", que também
      herdou o campo "Valor da comissão por café servido" (removido do
      admin de `/mesas/gerenciar`, que não tinha mais nenhum motivo pra
      carregar `commission_settings`). Extraído `getBreakfastCommissionPotForRange`
      (`src/lib/actions/breakfast-commission.ts`) do cálculo que já
      existia duplicado no Resumo Executivo — mesma regra de sempre
      (suítes elegíveis × valor por café servido, com fallback e
      congelamento por mês já estabelecidos desde a Parte 27), agora numa
      função só, reaproveitada pelo Resumo Executivo e pela nova tela.
    - **Cards do Resumo Executivo renomeados**: "Comissão do mês" →
      "Comissão Suítes e Café"; "10% bar total" → "Comissão Bar" — mesmos
      valores de sempre, só o rótulo mudou.
    - **E-mail de envio virou tela própria**: o card "E-mail da
      contabilidade" (Parte 06) saiu da aba "Consumo por suítes" de
      `/frigobar` e virou a tela **"Cadastrar e-mail de envio"**
      (`/dashboard/email-envio`), último item do menu do Resumo Executivo
      — card renomeado **"E-mail de envio"**, já que agora serve dois
      propósitos (recibo de conta paga e demonstrativo de comissões). Os
      nomes internos (`receipt_settings`, `accounting_email`,
      `getReceiptSettings`/`updateAccountingEmail`) não mudaram, só o
      texto visível e a tela em que aparece — mesma convenção já registrada
      na Parte 12 pra "Quarto" → "Suíte".
    - **Histórico**: coluna "Comissão (R$)" do card "Resumo diário"
      renomeada "Comissão Suítes e Café" (tabela e CSV); no card "Por
      camareira — ocorrências e comissão de bar", coluna "Total 10% bar no
      período" renomeada "Comissão Bar" e nova coluna "Comissão Suítes e
      Café" acrescentada ao final — essa última **sempre ao vivo**, pra
      qualquer período arbitrário escolhido no filtro do Histórico (não o
      retrato pontual gravado pelo botão "Calcular", que é específico de
      "o mês inteiro anterior a hoje"), via `getSuitesCafeCommissionForPeriod`.
    - **Limitação aceita conscientemente**: o percentual de serviços e o
      pote usados na estimativa do mês corrente e no cálculo do mês
      passado consideram só as camareiras **atualmente ativas** — uma
      camareira desligada no meio do período não aparece nem tem seus
      serviços contados (diferente da comissão de bar, que deriva as
      camareiras diretamente das comandas já lançadas, sem depender de
      quem está ativa hoje). Não corrigido por não ter sido pedido e por
      exigir mesclar duas fontes diferentes (roster atual + histórico de
      tarefas) só pra um caso raro (saída de uma camareira no meio do
      mês).
    - **Testado**: fluxo completo via sessão autenticada real (mesma
      técnica da Parte 32) contra o `next dev` local — nota incrementada
      de 5 para 6 via stepper, botão "Calcular comissão do mês passado"
      gravando corretamente em `commission_statements` (conferido também
      direto no Postgres local), PDF baixado com `Content-Type:
      application/pdf`, e todas as telas/rótulos renomeados confirmados
      presentes (Resumo Executivo, Comissões das camareiras, E-mail de
      envio, Histórico) e ausentes nos lugares antigos (Mesas do Café,
      Consumo de Bar e Frigobar).
43. **Parte 36 — Exclusão da conta "admin-camareira" e fechamento no dia
    25 em vez do fim do mês** (22/09/2026, feita direto em `main`, pós
    parte 35; duas correções pedidas pelo proprietário depois de ver a
    Parte 35 em produção):
    - **"admin-camareira" excluída de comissões e demonstrativos**: essa
      conta (mencionada desde a Parte 08, seção 15, como "de origem
      duvidosa") é usada pelo próprio admin só pra teste/ajuste, nunca uma
      camareira de verdade — passou a ser ignorada em todo cálculo de
      comissão e em todo relatório/demonstrativo que lista camareiras.
      Nova constante `EXCLUDED_CAMAREIRA_NAME` (`src/lib/commission-math.ts`,
      valor `"admin-camareira"`, comparado pelo nome — não existe nenhum
      outro sinal no banco pra distinguir essa conta de uma camareira
      real, já que o papel dela é `camareira`), usada em duas pontas: um
      `.neq("name", ...)` na busca de camareiras ativas
      (`getActiveCamareiras`, `src/lib/actions/commission.ts` —
      afeta a estimativa do mês corrente, o fechamento do período e a
      coluna do Histórico) e um filtro equivalente dentro de
      `summarizeBarCommissionRows` (`src/lib/actions/comandas.ts`, afeta
      `getBarCommissionByCamareira`/`getBarCommissionByCamareiraForPeriod`,
      logo os cards de comissão de bar do Resumo Executivo, "Comissões das
      camareiras" e Histórico). Escopo deliberadamente restrito a
      comissões — a conta continua aparecendo normalmente em telas sem
      relação com dinheiro (Planejamento Diário, "Por camareira —
      serviços" do Histórico etc.), que não foram tocadas por não terem
      sido pedidas.
    - **Fechamento do período de comissão de serviços nas suítes e no
      café passou do fim do mês calendário pro dia 25**: a comissão do mês
      precisa estar pronta e paga **antes** do mês terminar, não só depois
      — fechar junto com o calendário não deixava tempo hábil. Novo
      conceito **"último período fechado"**, sempre com ~1 mês de duração
      mas alinhado ao dia 25 em vez do dia 1: o período que fecha no dia
      25 de um mês vai do dia 26 do mês anterior até esse dia 25. O dia 25
      em si ainda conta como parte do período **em formação** (só fecha a
      partir do dia 26) — ou seja, entre os dias 26 de um mês e 25 do mês
      seguinte, "o último período fechado" é sempre o mesmo, até o
      seguinte (fechado no próximo dia 25) tomar o lugar dele. Implementado
      em `closedPeriodRange` (`src/lib/commission-math.ts`, função pura,
      testada isolada contra 11 datas de borda antes de integrar —
      inclusive troca de ano, ex.: 1º/25/26 de janeiro calculando
      corretamente dezembro do ano anterior como período fechado). O botão
      "Calcular comissão do mês passado" virou **"Calcular comissão do
      último período"** (`calculateClosedPeriodCommissionStatement`, ex-
      `calculatePreviousMonthCommissionStatement`) e
      `getPreviousMonthDemonstrativo` virou `getClosedPeriodDemonstrativo`.
      A coluna `commission_statements.month` (que guardava o dia 1 do mês
      calendário) foi renomeada `period_end` (guarda a data do dia 25 de
      fechamento) via migration `043_commission_period_cutoff_day25.sql`,
      que também apaga as linhas já calculadas sob a regra antiga (mês
      calendário) — não correspondem a nenhum período da regra nova, e o
      valor em R$ que carregavam era todo zero (dado de teste); a nota de
      cada camareira (`profiles.service_quality_score`, já ajustada de
      verdade em produção antes desta parte) não foi afetada, só o
      cálculo em R$ precisa ser refeito.
    - **Terminologia "mês passado" → "último período (mês)"**: em todo
      lugar que mostrava "mês passado" pra esse fechamento — botão,
      subtítulo do card, mensagem de "ainda não calculado", título do PDF,
      assunto/corpo do e-mail — passou a mostrar "Último período" seguido,
      entre parênteses, do nome do mês em que cai o dia 25 de fechamento
      (ex.: período de 26/07 a 25/08 vira "Último período (Agosto de
      2026)"). A estimativa do mês corrente (ao vivo, informativa)
      continua com sua própria rotulagem por mês calendário — não foi
      pedido pra mudar, e não é o "último período fechado".
    - **Testado**: `closedPeriodRange` verificada isolada contra 11 casos
      sintéticos antes de integrar; fluxo completo (clicar "Calcular
      comissão do último período", conferir "Último período (Agosto de
      2026)" na tela, baixar o PDF) testado via sessão autenticada real
      contra o `next dev` local, com o valor gravado em
      `commission_statements.period_end` conferido direto no Postgres
      (`2026-08-25` pra hoje 22/09/2026, batendo com o esperado — antes do
      dia 25 de setembro, o último período fechado ainda é o de agosto).
      Migration aplicada em produção depois do teste local.
44. **Parte 37 — Camareira desligada não some do histórico de comissão, e
    corte no dia 25 estendido pra comissão de bar** (22/09/2026, feita
    direto em `main`, pós parte 36; duas correções pedidas pelo
    proprietário sobre a Parte 36):
    - **Camareira que deixou de ser usuária do sistema continua
      aparecendo nas tabelas/demonstrativos/relatórios de comissão
      referentes a quando ela trabalhou** — antes, `getActiveCamareiras`
      (usada pela estimativa do mês corrente, pelo fechamento do último
      período e pela coluna do Histórico da comissão de serviços nas
      suítes e no café) só olhava camareiras com `active = true`, então
      desativar alguém a fazia sumir retroativamente de qualquer período
      em que ela realmente trabalhou — essa lacuna já tinha sido
      documentada como "limitação aceita conscientemente" na Parte 35, e
      o proprietário pediu pra corrigir. Renomeada pra
      `getCamareiraRoster(supabase, from, to)`: agora soma as camareiras
      ativas de hoje com qualquer camareira que tenha pelo menos um
      serviço concluído no intervalo pedido, mesmo já desativada
      (buscando o nome/nota dela via o join de `daily_room_tasks` com
      `profiles`, já que a query original só olhava a tabela `profiles`
      diretamente). "admin-camareira" continua sendo a única exceção
      (nunca entra, ativa ou não). A comissão de bar já não tinha esse
      problema — sempre derivou a lista de camareiras diretamente das
      comandas lançadas (`created_by`), nunca de um filtro por `active`.
    - **O corte no dia 25 e o termo "último período" passaram a valer
      também pra comissão de 10% do bar por camareira**, no card
      "Comissão de 10% do bar por camareira" dentro de "Comissões das
      camareiras" — antes mostrava "Mês atual"/"Mês anterior" (mês
      calendário, sempre ao vivo). Diferente da comissão de suítes e
      café, a comissão de bar não depende de nenhuma nota editável que
      precise ser capturada num instante — o valor de um período já
      fechado nunca muda sozinho, então **não precisou de um botão
      "Calcular" nem de uma tabela de retrato congelado**: nova função
      `getBarCommissionScreenSummary` (`src/lib/actions/comandas.ts`)
      simplesmente chama `getBarCommissionByCamareiraForPeriod` (já
      existente) duas vezes — uma pro mês corrente até hoje ("estimativa",
      mesmo texto/conceito já usado no card de suítes e café), outra pro
      intervalo do último período fechado (`closedPeriodRange`, a mesma
      função pura da Parte 36) — sempre recalculada ao vivo a cada
      carregamento da tela. `getBarCommissionByCamareira` (mês atual/mês
      anterior calendário) **não foi tocada**, continua servindo só o
      card "Comissão Bar" do Resumo Executivo, que não foi pedido pra
      mudar. `CamareiraBarCommissionTable` foi ajustada pras novas colunas
      ("Mês corrente (estimativa)" / "Último período (Mês)") com um
      parágrafo explicativo acima da tabela.
    - **Helper de rótulo de mês centralizado**: `monthLabelPt`, que vivia
      duplicada em `commission-statement-pdf.tsx` e
      `suites-cafe-commission-panel.tsx`, virou `monthYearLabelPt` em
      `src/lib/date.ts` (usada também pelo novo texto do card de bar) —
      elimina a duplicação e garante que "Último período (Mês de Ano)"
      seja formatado exatamente igual em toda parte (tela, PDF, e-mail).
    - **Testado**: cenário criado direto no Postgres local — uma
      camareira com `active = false` e duas tarefas concluídas (uma em
      agosto, dentro do último período fechado; outra em setembro, dentro
      do mês corrente) — confirmado que ela aparece na estimativa do mês
      corrente, no demonstrativo do último período fechado (depois de
      clicar "Calcular") e no Histórico filtrado por agosto, via sessão
      autenticada real contra o `next dev` local. O card de bar
      confirmado mostrando as duas colunas novas com os rótulos e o texto
      explicativo corretos. Fixture de teste removida do banco local
      depois.
45. **Parte 38 — Camareira nova não pode "existir" em períodos anteriores
    ao próprio cadastro** (23/09/2026, feita direto em `main`, pós parte
    37; lacuna encontrada numa pergunta de verificação do proprietário
    depois de ver a Parte 37): a Parte 37 corrigiu a metade "quem já
    saiu" do problema (uma camareira desligada não podia sumir de um
    período em que trabalhou de verdade), mas deixou passar a metade
    oposta — `getCamareiraRoster` incluía **todas** as camareiras ativas
    hoje em **qualquer** período consultado, mesmo um período de antes de
    ela sequer ter sido cadastrada. Isso não era só uma linha "0%" a
    mais: no cálculo de comissão de serviços nas suítes e no café, a nota
    dela entra numa soma compartilhada (percentual da nota de cada
    camareira sobre a soma de todas) — incluir uma camareira que nem
    existia ainda diluía indevidamente a fatia de quem realmente
    trabalhou naquele período antigo. A comissão de bar nunca teve esse
    risco, por não repartir pote nenhum — é sempre 10% direto do que a
    própria camareira vendeu.
    - **Correção**: a metade "ativas hoje" de `getCamareiraRoster` ganhou
      `.lt("created_at", nextDayBrasiliaUtcBoundary(to))` — só entra
      automaticamente quem já existia até o fim do período consultado.
      Sem limite pro início: cadastrada no meio de um período (inclusive
      o mês corrente em andamento), ela conta normalmente desde que já
      exista até o fim do intervalo.
    - **Bug real encontrado ao testar, corrigido na mesma leva**: a
      primeira tentativa comparou `profiles.created_at` (um instante real
      em UTC) contra uma string ingênua tipo `"2026-09-22T23:59:59"` —
      como o Postgres interpreta essa string sem fuso como já sendo UTC,
      e Brasília é UTC-3, uma camareira cadastrada às 21h de um dia
      (horário de Brasília, ainda "hoje" pro app) já corresponde a 00h do
      dia seguinte em UTC — ficando de fora por engano numa janela de até
      3 horas por dia. Descoberto testando o cenário na prática (camareira
      criada "agora" não aparecia na própria estimativa do mês corrente,
      que deveria obviamente incluí-la). Corrigido com
      `nextDayBrasiliaUtcBoundary` (nova função em `src/lib/date.ts`):
      calcula meia-noite de Brasília do dia seguinte ao limite pedido,
      já convertida pra UTC (`Date.UTC(..., 3, 0, 0)` — Brasil não observa
      horário de verão desde 2019, então o deslocamento fixo de 3h é
      suficiente, sem precisar tratar DST). **Limitação relacionada,
      identificada mas deliberadamente não corrigida nesta parte**: as
      consultas de comissão de bar por período (`fetchBarCommissionRows`,
      `src/lib/actions/comandas.ts`, desde a Parte 05) comparam
      `bar_comandas.created_at` contra strings igualmente ingênuas
      (`${from}T00:00:00`/`${to}T23:59:59`) — mesma categoria de erro de
      fuso, pré-existente, fora do escopo desta parte (não foi pedida) —
      registrado aqui como pendência conhecida caso vire relevante no
      futuro (ex.: uma comanda lançada bem tarde da noite podendo cair no
      "dia errado" num relatório por período).
    - **Testado**: camareira de teste criada "agora" (sem nenhum dado em
      agosto) — confirmado que ela **não** aparece no Histórico filtrado
      por agosto (antes do cadastro dela) e **aparece** normalmente na
      estimativa do mês corrente (que inclui hoje, dia do cadastro) — via
      sessão autenticada real contra o `next dev` local. Fixture removida
      do banco local depois.
46. **Parte 39 — Auditoria geral de horário/fuso horário/data em todo o
    app** (23/09/2026, feita direto em `main`, pós parte 38; pedido
    explícito do proprietário depois de ver a "comparação ingênua de
    data" da Parte 38 — corrigir tudo dessa categoria em todo o sistema,
    não só onde já tinha sido encontrado). Passado o codebase inteiro a
    limpo (todo `new Date(`, toda comparação/filtro contra coluna
    `timestamptz`, todo `.slice(0, 10)` em timestamp, toda formatação de
    data/hora exibida na tela) — 12 pontos de correção encontrados, um
    deles um bug real de matemática de datas (não só de fuso):
    - **Bug crítico, não é de fuso horário**: `daysBetween`
      (`src/lib/stays/derive-planning.ts`), usada pela fórmula de troca
      de roupa de cama e pela contagem de noites de Chegadas & Saídas,
      construía `Date.UTC(...)` passando o mês 1-indexado (vindo direto
      do split de "YYYY-MM-DD") sem subtrair 1 — `Date.UTC` espera o mês
      0-indexado. O erro é sistemático (desloca a data ~1 mês pra
      frente), então cancelava certinho quando as duas datas caíam no
      mesmo mês calendário (por isso nunca foi percebido), mas dava
      contagem de noites **errada** sempre que uma estadia cruzava uma
      virada de mês — verificado: `daysBetween("2026-08-30",
      "2026-09-02")` tinha que dar 3 e dava 2, porque agosto (31 dias) e
      "setembro deslocado pra outubro" (30 dias) têm tamanhos diferentes.
      Corrigido subtraindo 1 do mês nos dois lados antes de `Date.UTC`;
      verificado contra 5 casos sintéticos (mesmo mês, virada de mês,
      virada de ano, ano bissexto e não-bissexto) antes de integrar.
    - **Comparações ingênuas de data contra coluna `timestamptz`** (mesma
      categoria do bug já corrigido na Parte 38 pra `profiles.created_at`
      — comparar contra uma string tipo `${to}T23:59:59` faz o Postgres
      interpretar como UTC, errando por até 3h já que Brasília é UTC-3):
      corrigidas em `fetchBarCommissionRows`
      (`src/lib/actions/comandas.ts` — a própria pendência já registrada
      na Parte 38) e em `getRoomBillSnapshotForDate`
      (`src/lib/actions/room-bills.ts`, usada pela visão do admin de um
      serviço concluído). Ambas passaram a usar as novas funções
      `startOfDayBrasiliaUtc`/`nextDayBrasiliaUtcBoundary`
      (`src/lib/date.ts`).
    - **`.slice(0, 10)` num timestamp real pra "descobrir a data"**: dá o
      dia em **UTC**, que já é o dia seguinte pra qualquer horário entre
      21h e 23h59 em Brasília — um pagamento feito às 23h de um dia podia
      ser contado no dia (e potencialmente no mês) seguinte. Encontrado
      em `getPaidPoolbarRows`/`getPaidMinibarRows` (`poolbar.ts`/
      `minibar.ts` — agrupamento de consumo por dia/mês, usado no
      Histórico e no Resumo Executivo), em `getBarCommissionByCamareira`
      (`comandas.ts` — o bucketing "mês atual/mês anterior" do card
      "Comissão Bar" do Resumo Executivo) e em dois lugares de exibição
      (`frigobar-rooms-panel.tsx`/`consumo-quartos-panel.tsx`, a data da
      "última conta paga"). Todos corrigidos com a nova função
      `dateKeyInBrazil` (`src/lib/date.ts`), que usa
      `Intl.DateTimeFormat` com `timeZone: "America/Sao_Paulo"` em vez de
      fatiar a string.
    - **Exibição de hora sem fuso explícito**: três componentes
      reimplementavam localmente uma formatação "dd/mm hh:mm" (ou com
      ano) via `toLocaleString("pt-BR", {...})` sem `timeZone` — usa o
      fuso de quem executa o código, não o de Brasília. Em componentes de
      **servidor** (`week-maintenance-table.tsx`,
      `(admin)/ocorrencias/occurrence-list.tsx`), isso rodava na Vercel
      (UTC) e mostrava a hora **3h adiantada** pro admin — bug ativo em
      produção, não só teórico. Em `manutencao/ocorrencias/occurrence-work-list.tsx`
      (componente de **cliente**), o risco era menor na prática (o
      navegador de quem usa o app já costuma estar no fuso de Brasília),
      mas igualmente corrigido por consistência. `week-maintenance-table.tsx`
      passou a usar `formatDateTimePt` (`src/lib/date.ts`, já correto,
      mesmo formato "dd/mm hh:mm"); os outros dois mantiveram sua própria
      função local (formato com ano, diferente do padrão) só acrescentando
      `timeZone: BRAZIL_TIME_ZONE` (agora exportada de `date.ts`).
    - **`addDaysKey`/`mondayKey` (`src/lib/date.ts`)**: construíam a data
      com `new Date(y, m-1, d)` (construtor **local**, dependente do fuso
      do processo que roda o código) e depois liam de volta com
      `toISOString()` (sempre **UTC**) — mistura que o próprio comentário
      de `nowInBrazil()` já alertava pra nunca fazer. Na prática nunca
      quebrou (Brasília é UTC-3 e a Vercel roda em UTC — os dois "atrás"
      ou iguais a UTC, então meia-noite local nunca vira o dia anterior
      em UTC), mas era frágil e violava a convenção já estabelecida no
      arquivo. Corrigido pra `Date.UTC`/`getUTCDate`/`setUTCDate`,
      igual ao resto do arquivo; `fridayKey` (que depende dos dois) ganha
      a correção de graça.
    - **Bug de UI encontrado no meio do teste, não relacionado a fuso
      horário**: ao testar a tela `/ocorrencias/historico`, apareceu um
      erro de hidratação do React. Investigado a fundo (inclusive
      isolando as mudanças desta parte com `git stash` pra confirmar que
      já existia antes) — não é bug de data, é o mesmo padrão de HTML
      inválido já documentado e corrigido uma vez antes no projeto
      (Parte 04, seção "Convenções e decisões importantes"): uma
      `<TableRow>` de totais como filha direta de `<Table>`, fora de
      `<TableBody>`/`<TableFooter>`. Corrigido no mesmo padrão
      (envolvendo com `<TableFooter>`), aproveitando que já estava sendo
      testado. Depois de corrigido, varredura via sessão real em todas as
      25 telas do admin + 5 da camareira + 2 da manutenção não encontrou
      mais nenhum erro de hidratação.
    - **Testado**: `daysBetween` e as funções novas de `date.ts` testadas
      isoladas (fora do Next.js, funções puras) contra casos sintéticos;
      depois, sessão autenticada real contra o `next dev` local
      percorrendo todas as telas do app (admin, camareira, manutenção)
      sem nenhum erro de console/hidratação. Sem migration — só mudanças
      de código, nenhuma alteração de schema.
47. **Parte 40 — "Questões e Respostas" reestruturada: duas novas
    perguntas dedicadas (comissões e suítes disponíveis)** (23/09/2026,
    feita direto em `main`, pós parte 39): a pergunta 9 ("Resumo
    executivo") tinha acumulado, ao longo das Partes 33/35/36/37/38, dois
    parágrafos muito longos dentro da própria lista de itens do menu — a
    regra completa de "Suítes vagas e limpas, disponíveis para alugar" e
    a explicação completa das duas comissões (bar e suítes/café,
    incluindo o conceito de "último período fechado", a fórmula de
    repartição por nota, e quem entra/não entra no cálculo). Pedido do
    proprietário pra separar os dois em perguntas próprias, deixando na
    pergunta 9 só uma frase curta remetendo a cada uma.
    - **Pergunta 10 (nova) — "Como o sistema decide quais suítes estão
      disponíveis pra alugar, e se estão limpas ou sujas?"**: a regra de
      negócio completa da Parte 33 (Troca/Arrumação/Saída com
      Chegada/Somente Chegada = ocupada; Somente Saída = disponível,
      limpa se concluída; suíte já vaga = olha a última tarefa de
      qualquer tipo, só conta como limpa se for especificamente uma
      Somente Saída concluída), incluindo o porquê de uma Saída com
      Chegada antiga não servir de sinal de limpeza.
    - **Pergunta 11 (nova) — "Como funciona o cálculo das comissões das
      camareiras?"**: reúne, numa pergunta só, o que estava espalhado
      entre a Parte 35 (fórmula de repartição, nota editável) e as Partes
      36-38 (conceito de "último período fechado" no dia 25 — explicado
      uma vez só, já que vale pras duas comissões — exclusão de
      "admin-camareira", e as duas regras de camareira desligada/nova).
      Estruturada com subtítulos (mesmo padrão já usado na pergunta 1)
      pra ficar navegável apesar do tamanho: "O último período fechado",
      "Comissão de 10% do bar por camareira", "Comissão de serviços nas
      suítes e no café", "Quem entra no cálculo" e "No Histórico" (essa
      última explicando por que a coluna do Histórico usa a nota atual,
      ao vivo, diferente do retrato congelado do botão "Calcular").
    - **Pergunta 9 enxugada**: os dois itens da lista viraram uma frase
      cada, remetendo pra pergunta 10/11 — mesmo padrão de
      referência cruzada ("ver pergunta N") já usado no resto da página.
      As referências a essas duas perguntas em outros pontos da página
      (pergunta 4 sobre Mesas do café, pergunta 5 sobre bar/frigobar,
      pergunta 12 — ex-pergunta 10, Histórico, renumerada por causa das
      duas inserções) foram todas atualizadas pros novos números.
    - Nenhuma mudança de comportamento do app — só reorganização de
      conteúdo já existente na tela de referência, mais uma reafirmação
      da lição já registrada desde a Parte 18: como esse conteúdo é
      escrito à mão, vale revisá-lo sempre que uma parte futura mudar
      algo que ele descreve, em vez de deixar acumular.
48. **Parte 41 — Forma de pagamento ao confirmar conta paga, e PDF da conta
    fechada pra camareira** (23/09/2026, feita direto em `main`, pós parte
    40; dois pedidos do proprietário na mesma leva, o primeiro como recorte
    de uma proposta maior de integração externa ainda só em análise — ver
    `PRD_consumos-api-joao-v1.md` — que ele decidiu adiantar como mudança
    real no app, o segundo pedido separado no meio da implementação do
    primeiro):
    - **Forma de pagamento**: `pay_room_bill` (confirmar "Pagamento
      efetuado") passou a exigir também qual das 5 formas de pagamento foi
      usada — `payment_method` novo enum (`pix`/`cartao_credito`/
      `cartao_debito`/`transferencia_bancaria`/`dinheiro`), nova coluna
      `room_bills.payment_method` (migration `044_payment_method.sql`).
      **Deliberadamente sem valor nem parcial/estorno**: o proprietário
      confirmou que o valor cobrado é sempre o total já calculado ao
      fechar a conta (nunca digitado à parte) e que não existe pagamento
      parcial nem estorno neste app — só o método precisa ser informado.
      Na tela "Consumo por quartos" da camareira
      (`consumo-quartos-panel.tsx`), o botão "Pagamento efetuado" abre um
      diálogo (`Dialog` + `Select`, mesmo padrão já usado no seletor de
      suíte da comanda) com as 5 opções; confirmar chama
      `markRoomBillPaid(roomId, paymentMethod)`. A forma escolhida aparece
      também pro admin, só leitura, em "Consumo por quartos"
      (`frigobar-rooms-panel.tsx`) — tanto na lista "Contas pagas" quanto
      na linha "Última conta paga" de cada suíte.
    - **"Ver PDF da conta"**: botão novo na tela da camareira, sempre
      visível ao lado dos outros (não só quando a conta está fechada) mas
      **habilitado só quando `status === 'fechada'`** — desabilitado
      enquanto a conta está aberta (original) ou reaberta. Ao clicar, leva
      a `/bar-piscina/conta/[billId]`, uma tela nova com `<BackLink
      href="/bar-piscina">` (pro "retorno à página anterior" pedido) e um
      `<iframe>` apontando pra uma rota de API nova,
      `/api/room-bills/[billId]/conta` — gera o PDF da conta **ainda não
      paga** na hora (reaproveitando `renderReceiptPdf`/
      `@react-pdf/renderer`, mesmo mecanismo do recibo de pagamento da
      Parte 06), pro hóspede conferir e a camareira poder mostrar antes de
      cobrar. O visualizador de PDF nativo do navegador já dá os ícones de
      salvar/baixar e imprimir dentro do iframe, sem precisar de nenhum
      botão de download construído à mão.
      **Deliberadamente uma rota nova, separada da já existente**
      `/api/room-bills/[billId]/receipt` (Parte 06): aquela é o recibo de
      pagamento, e continua **admin-only** por decisão já tomada
      ("camareira nunca vê o PDF" do recibo financeiro) — misturar as duas
      teria enfraquecido essa regra sem necessidade. A rota nova aceita
      tanto `camareira` quanto `admin`, e **confere de novo no servidor**
      que a conta está `fechada` bem na hora de gerar o PDF (não só
      confia no botão desabilitado da UI, mesmo padrão de nunca confiar só
      no lado do cliente pra estado sensível já usado no resto do app) —
      se a conta tiver sido paga ou reaberta entre o carregamento da tela
      e o clique, devolve 404 em vez de vazar o PDF de outro estado.
      `getRoomBillReceiptData` (Parte 06) foi generalizada pra servir os
      dois casos (recibo pago e conta fechada): calcula o texto/data do
      subtítulo do PDF a partir do `status` atual da conta (`"Pagamento
      registrado em" + paid_at` ou `"Conta fechada em (aguardando
      pagamento)" + closed_at`) em vez de assumir sempre paga — o campo
      `ReceiptData.paid_at` foi renomeado pra `statusLabel`/`statusDate`
      genéricos (`receipt-pdf.tsx`), refletido no único outro lugar que
      construía esse objeto (`sendReceiptEmail`, sem mudança de
      comportamento — continua só sendo chamada após pagamento de
      verdade).
    - **Risco real evitado, não um bug**: a mudança de assinatura do
      `pay_room_bill` (de 1 pra 2 parâmetros) exigiu apagar a versão antiga
      da função (`drop function if exists pay_room_bill(uuid)`) antes de
      criar a nova — sem isso, as duas ficariam coexistindo como funções
      sobrecarregadas. A migration foi aplicada em produção **antes** do
      código novo ser publicado (prática já usada no projeto), o que
      deixou uma janela real, ainda que curta, em que o código antigo em
      produção (chamando a função com 1 argumento só) teria falhado ao
      tentar confirmar um pagamento — por isso o commit+push desta parte
      foi feito imediatamente após aplicar a migration, sem esperar, para
      minimizar essa janela.
    - **Testado**: `npm run eslint`/`npm run build` limpos (rota nova
      aparece na árvore: `/bar-piscina/conta/[billId]`,
      `/api/room-bills/[billId]/conta`); migration aplicada com sucesso no
      Postgres local via Docker e em produção via migration do Supabase.
      **Não testado ponta a ponta via sessão real desta vez**: o ambiente
      Supabase local via Docker estava com o gateway (Kong/Auth, porta
      54321) fora do ar no momento — containers do banco (`db`) e dos
      outros serviços seguiam saudáveis, mas sem porta publicada pro host
      nessa leva — impedindo login/sessão local; verificado só por
      build+lint (checagem de tipos completa) e pela aplicação bem-sucedida
      das duas migrations, sem checagem funcional de tela via navegador
      desta vez. Vale investigar essa falha do ambiente local numa próxima
      sessão antes de testar mudanças futuras dessa forma.
49. **Parte 42 — Conta dividida por hóspede em dias de Saída com Chegada**
    (23/09/2026, feita direto em `main`, pós parte 41; desenhada em modo de
    planejamento antes de implementar — ver
    `PRD_consumos-api-joao-v1.md` pra origem do problema e o histórico de
    decisão completo na conversa): até aqui, `room_bills` era sempre 1
    conta por **suíte**, nunca por hóspede — um índice único garantia no
    máximo 1 conta não-paga por quarto. Isso quebrava exatamente no dia de
    "Saída com Chegada": se o hóspede que sai não pagasse antes de o
    hóspede novo chegar e começar a consumir, os dois consumos se
    misturavam na mesma conta, sem nenhuma forma de separar depois quem
    consumiu o quê.
    - **Decisão de design, descartando a alternativa mais óbvia**: a
      solução **não** faz a camareira escolher o hóspede por nome numa
      lista vinda da Stays — a identidade do hóspede lá não é uma chave
      estável, e depender dela travaria o lançamento de consumo (uma ação
      com dinheiro envolvido, todo dia) se a Stays estivesse fora do ar.
      Em vez disso: a conta da suíte só se divide em duas **nos dias em
      que isso realmente acontece**, rotuladas pela própria situação do
      hóspede — **"saída de hoje"** / **"chegada de hoje"** (algo que o
      hóspede sempre sabe sobre si mesmo, sem precisar de nome) — com o
      nome vindo da Stays aparecendo só como reforço opcional entre
      parênteses, nunca bloqueando nada se a busca falhar. Em qualquer dia
      sem troca (a esmagadora maioria), nada muda — zero telas novas, zero
      perguntas novas, continua exatamente 1 conta por suíte como sempre.
    - **Schema** (migration `045_room_bill_guest_slot.sql`): novo enum
      `room_bill_guest_slot` (`'unica'` | `'saida_hoje'` | `'chegada_hoje'`),
      nova coluna `room_bills.guest_slot` (padrão `'unica'`) e
      `guest_name_hint` (só exibição, nunca chave). O índice único virou
      `(room_id, guest_slot) where status <> 'paga'` — permite até 2
      contas não-pagas por suíte, uma por slot. As 7 funções `security
      definer` que resolviam "a conta da suíte" só por `room_id`
      (`ensure_room_bill`, `close_room_bill`, `reopen_room_bill`,
      `pay_room_bill`, `set_room_bill_service_charge_waived`,
      `submit_comanda`, `edit_comanda`) ganharam `p_guest_slot` com valor
      padrão `'unica'` — como é um parâmetro opcional, toda chamada
      existente continuou funcionando sem nenhuma mudança de
      comportamento. `pay_room_bill` ganhou uma guarda a mais: só cria uma
      conta `'unica'` nova depois de pagar se não sobrar **nenhuma** outra
      conta não-paga pro mesmo quarto — sem isso, pagar a conta de quem
      sai num dia dividido criaria uma terceira conta desnecessária, com a
      de "chegada de hoje" já ativa.
    - **Quem cria a divisão**: `syncStaysPlanning`
      (`src/lib/actions/stays-sync.ts`) — no mesmo loop que já calcula
      `deriveWorkType` pra cada quarto/dia, quando o tipo é `'preparacao'`
      (Saída com Chegada) e a data é hoje, `splitRoomBillForTurnover`
      relabela a conta `'unica'` existente (preservando os itens já
      lançados, sem apagar/recriar nada) como `'saida_hoje'` e cria a
      conta nova `'chegada_hoje'`, vazia — idempotente (não faz nada se a
      divisão já aconteceu) e roda sempre, com ou sem `force`: diferente
      de `stays_locked`/lápides, isso não é preferência do admin, é
      integridade de cobrança.
    - **Frigobar no checklist de Saída com Chegada — correção importante
      ao entendimento inicial**: o frigobar conferido pela camareira
      nesse checklist só pode ser do hóspede que está **saindo** — o
      hóspede novo ainda não pôde entrar na suíte (só entra depois que a
      camareira libera) e quem saiu não pode ter voltado (já retirou as
      malas). `checklist-detail.tsx` resolve isso automaticamente
      (`task.task_type === 'preparacao' ? 'saida_hoje' : 'unica'`), sem
      perguntar nada à camareira.
    - **Sinal de "frigobar já conferido", sem nenhuma coluna nova**: a
      conversa expôs um problema real já existente (não introduzido por
      esta parte): o frigobar do hóspede que sai pode ser lançado em dois
      lugares — no checklist (se a conta ainda estiver aberta quando a
      camareira limpa a suíte) ou em "Consumo por quartos" > "Lançar
      consumo adicional" (se a conta já tiver fechado antes disso
      acontecer) — sem nenhum aviso dizendo qual dos dois já aconteceu.
      Resolvido reaproveitando `daily_room_tasks.status`: em
      `getRoomBillsOverview` (`room-bills.ts`), `departureFrigobarStatus`
      vira `"confirmed_via_checklist"` se a tarefa de saída (`preparacao`
      ou `somente_saida`) está `concluido`, ou
      `"pending_needs_manual_entry"` se a conta já está `fechada` e a
      tarefa não está `concluido` — mostrado como nota ao lado do campo
      "Lançar consumo adicional" em `consumo-quartos-panel.tsx`.
    - **Telas**: `getRoomBillsOverview`/`getRoomsForComandaSelector`
      passaram de "1 entrada por quarto" pra "1 entrada por conta não-paga
      daquele quarto" (`flatMap` em vez de `map`) — numa suíte dividida,
      aparecem 2 linhas em vez de 1, tanto no acordeão de "Consumo por
      quartos" (camareira e admin, `key` trocado de `room_id` pra
      `bill_id`) quanto no seletor de suíte da comanda (`comanda-form.tsx`,
      chave composta `room_id::guestSlot` já que `room_id` sozinho deixa
      de ser único). Em qualquer dia sem divisão, o comportamento e a
      aparência são idênticos a antes.
    - **PIX renomeado por `bill_id`**: `/bar-piscina/pix/[roomId]` virou
      `/bar-piscina/pix/[billId]` — numa suíte dividida, "pagar com PIX"
      precisa apontar pra uma conta específica, não mais só pro quarto.
    - **Ambiente local (Docker) travado no meio da sessão**: ao tentar
      `npx supabase stop`/`start` pra reparar a falha já registrada na
      Parte 41 (Kong sem porta publicada), o Windows passou a recusar a
      porta 54322 inteira (`ports are not available... forbidden by its
      access permissions`) — uma exclusão de porta do
      Windows/Hyper-V/WSL, não um problema do Docker nem deste projeto.
      Resolvido pelo proprietário reiniciando o serviço de rede
      (`net stop winnat` / `net start winnat`, terminal administrador) —
      vale como primeiro remédio a tentar se esse erro específico
      ("access forbidden by its access permissions" numa porta do
      Supabase local) aparecer de novo no futuro.
    - **Testado**: cenário de divisão simulado diretamente no Postgres
      local (relabela uma conta existente com item de frigobar já
      lançado, cria a nova) pra dois quartos — um representando "checklist
      já concluído" (nota "já conferido" esperada) e outro "conta fechada
      antes do checklist" (nota "ainda não foi lançado" esperada).
      Verificado via sessão autenticada real (Playwright, login pela tela
      de verdade) contra o `next dev` local: as duas linhas aparecem com
      os rótulos e nomes corretos em "Consumo por quartos"; o item de
      frigobar pré-existente continua correto na conta relabelada; as
      duas notas aparecem nos cenários certos; o seletor de suíte da
      comanda mostra as duas opções, com a fechada desabilitada; pagar a
      conta de "saída de hoje" a marca como paga (com o método escolhido)
      sem criar uma terceira conta e sem afetar a conta de "chegada de
      hoje", que permanece intacta — confirmado também direto no Postgres
      depois do teste. Fixtures de teste removidas do banco local depois.
      `npm run build`/`eslint` limpos, com as rotas `/bar-piscina/pix/
      [billId]` e a árvore inteira do app compilando sem erros de tipo.
50. **Parte 43 — Conta ligada à reserva da Stays (`stays_reservation_id`)**
    (23/09/2026, feita direto em `main`, pós parte 42; desenhada em modo de
    planejamento — plano aprovado depois de o proprietário simplificar o
    requisito original dos itens 1 e 2 do `PRD_consumos-api-joao-v1.md`: o
    sistema financeiro não precisa de nenhuma hora — nem de início/fim de
    estadia, nem de início/fim de consumo —, só precisa saber, quando uma
    conta é **paga**, a qual reserva da Stays ela corresponde. Como uma
    reserva já é identificada de forma única por suíte + período +
    hóspede, não foi preciso nenhuma entidade "estadia" nova — só uma
    referência opaca à reserva, no mesmo espírito do `guest_slot` da Parte
    42: nunca o nome do hóspede como chave):
    - **Nova coluna `room_bills.stays_reservation_id`** (migration
      `046_room_bill_stays_reservation.sql`, texto livre, nullable, sem
      índice — só existe pra ser lida por uma futura API externa, nunca
      consultada por este app) — guarda o `_id` opaco da reserva
      (`StaysReservationRaw._id`, `src/lib/stays/client.ts`), nunca nome
      de hóspede.
    - **`splitRoomBillForTurnover` (Parte 42) virou
      `syncRoomBillForActiveReservation`, mais abrangente** — a função
      antiga só rodava no dia de Saída com Chegada; a nova roda **pra
      toda suíte com alguma reserva tocando hoje** (prioridade: chegando
      > ficando > saindo, decide qual é "a reserva ativa"), e resolve 3
      casos com a mesma lógica: (1) a conta que representa o ocupante de
      hoje já tem a referência certa → nada a fazer; (2) nunca foi
      carimbada → só preenche (cobre tanto o backfill de contas antigas
      quanto o primeiro ciclo depois de uma conta nova nascer); (3) tem
      uma referência **diferente** da reserva ativa hoje → a suíte trocou
      de ocupante (seja Saída com Chegada no mesmo dia, seja uma
      **vacância de alguns dias entre hóspedes**, sem pagamento entre
      eles — cenário que o `guest_slot` sozinho não cobria) → relabela a
      conta antiga pra `saida_hoje` (preservada intacta, ainda correta
      pra quem ficou devendo) e cria uma conta nova `chegada_hoje`,
      carimbada com a reserva ativa. Chamada de dentro do loop de
      `syncStaysPlanning` (`src/lib/actions/stays-sync.ts`), sempre, com
      ou sem `force` — não é preferência do admin, é integridade de
      cobrança.
    - **Limitação aceita conscientemente, documentada no código**: no
      caso (3) reaproveitando o rótulo "saída de hoje" pra uma vacância de
      vários dias, o texto fica um pouco impreciso (o hóspede pode ter
      saído há dias, não hoje) — aceitável porque o objetivo da tela ali é
      só sinalizar "essa conta não é do ocupante atual, alguém ainda
      deve", não a data exata da saída.
    - **Limitação relacionada, também aceita**: a referência só é gravada
      quando a sincronização roda — se uma conta nascer e for paga no
      mesmo dia antes de qualquer sincronização rodar depois disso, fica
      sem `stays_reservation_id`. Na prática isso quase nunca acontece: o
      proprietário confirmou que, sempre que uma reserva nova entra na
      Stays no meio do dia, o admin já roda a "Sincronização Stays
      Parcial" como procedimento operacional padrão — precisa disso de
      qualquer forma pra o serviço da suíte aparecer no Planejamento
      Diário (Somente Chegada, ou promover uma Somente Saída pra Saída
      com Chegada) — então esse carimbo já fica coberto de graça por um
      hábito que já existia antes desta parte.
    - **Testado**: os 3 casos da função simulados diretamente no Postgres
      local com valores fictícios (backfill de referência nula; já
      correto, sem mudança; referência divergente → relabela e preserva
      o item de frigobar já lançado na conta antiga, cria a nova
      carimbada) — todos bateram exatamente com o esperado. Além disso,
      **testado contra dados reais de produção da Stays** (mesmo truque
      de rota de API temporária já usado nas Partes 11/13/23, removida
      depois do teste): rodando a sincronização de verdade contra o banco
      local, as 4 suítes realmente ocupadas hoje foram carimbadas com IDs
      de reserva reais (formato de ObjectId da Stays), as suítes vagas
      ficaram corretamente sem referência nenhuma, e uma segunda chamada
      logo em seguida confirmou idempotência total (`updated: 0`, nenhuma
      conta duplicada criada). `npm run build`/`eslint` limpos.
51. **Parte 44 — API de consumos: autenticação, histórico de mudanças, os
    4 endpoints e o contrato OpenAPI** (23/09/2026, feita direto em
    `main`, pós parte 43; desenhada em modo de planejamento, escopo
    aprovado numa leva só cobrindo os itens 4, 5 e o contrato de
    `PRD_consumos-api-joao-v1.md`; o item 6 — homologação publicada — fica
    de fora de propósito, sujeito a autorização em separado antes de
    provisionar qualquer recurso novo):
    - **Autenticação de serviço (item 5)**: nova tabela
      `api_service_tokens` (migration `047`) — nunca guarda o token em
      texto puro, só o hash SHA-256 (`crypto.createHash("sha256")`); o
      valor gerado (`crypto.randomBytes(32).toString("base64url")`) só
      existe uma vez, mostrado num diálogo na nova tela do admin
      `/dashboard/api-tokens` (`src/lib/actions/api-tokens.ts` +
      `api-tokens-panel.tsx`, item novo no menu do Resumo Executivo).
      `src/lib/integration/auth.ts` (`validateServiceToken`) valida o
      header `Authorization: Bearer` de cada rota de
      `/api/integration/v1/*` contra o hash, via client admin/service-role
      — sem RLS de usuário, mesmo padrão já usado pela integração com a
      Stays. `/api/integration` foi somado ao `isPublic` do proxy
      (`src/lib/supabase/middleware.ts`), já que essas rotas não têm
      sessão/cookie nenhum, só o token de serviço.
    - **Histórico de mudanças (item 4), via trigger no banco, não em
      TypeScript** (migration `048`): `room_bills` ganhou `version`
      (incrementada a cada mudança) e `updated_at`; nova tabela
      `room_bill_change_events` (cursor = `id` bigserial, monotônico).
      Um trigger `before insert or update on room_bills` incrementa
      `version`/`updated_at` (evita recursão, já que roda antes de gravar
      a linha); um `after insert or update` grava o evento. Triggers em
      `room_bill_minibar_items`/`bar_comandas`/`bar_comanda_items` fazem
      um UPDATE "vazio" (`set version = version`) na `room_bills` pai só
      pra disparar o mecanismo acima — efeito cascata automático, sem
      duplicar lógica. **Decisão deliberada**: nenhuma Server Action
      precisou ser tocada — o objetivo era eliminar de vez o risco (já
      documentado neste arquivo) de esquecer um ponto de escrita ao
      instrumentar manualmente cada Server Action/função SQL que grava
      consumo. Retenção de 90 dias, limpeza somada ao cron diário já
      existente (`src/app/api/cron/stays-sync/route.ts`).
    - **Os 4 endpoints** (`src/app/api/integration/v1/`): `rooms`,
      `stay-accounts` (paginação por keyset, `id` como cursor — mais
      simples que um mecanismo de snapshot dedicado, dado o volume
      pequeno de contas desta pousada; `snapshot_id`/`sync_cursor` só na
      primeira página), `stay-accounts/{id}` e `changes` (cursor expirado
      → `410 CURSOR_EXPIRED`). Toda a montagem do objeto "conta" fica em
      `src/lib/integration/stay-accounts.ts`, reaproveitando
      `computeBillTotals` — que precisou **sair de
      `src/lib/actions/room-bills.ts` (arquivo `"use server"`, só pode
      exportar Server Actions assíncronas) e mudar pra
      `src/lib/room-bills.ts`** (já um módulo comum, sem `"use server"`,
      onde já vivia `getOrCreateCurrentBill`) — mesmo padrão já usado
      antes pra `commission-math.ts`/`commission.ts`.
    - **Bug real encontrado em teste manual, corrigido na mesma leva**: a
      primeira versão calculava `payment_data_quality`/
      `reported_paid_cents` só olhando `status === "paga"` — uma conta
      paga **antes** de a coluna `payment_method` existir (ou paga por
      algum caminho que nunca gravou o método) aparecia como
      `payment_data_quality: "complete"` mesmo sem nenhum pagamento
      registrado de verdade. Corrigido: os dois campos passaram a
      depender de `payments.length > 0` (se o array de pagamentos está
      vazio, é `"not_recorded"`, mesmo com a conta paga) — só encontrado
      testando contra uma conta paga de verdade no banco local, de antes
      da Parte 41 existir.
    - **Divergências do contrato original, documentadas no próprio
      `openapi.yaml`** (seção final do arquivo): sem `room_assignments`
      (troca de quarto não é rastreada); `items[]` agregado por (conta,
      produto), não por lançamento individual, sem hora/motivo de
      cancelamento por item; `payments[]` sempre 0 ou 1 elemento, nunca
      parcial/estorno; `reservation.reference` sempre `null` (só o `_id`
      opaco é guardado); `status` da conta com 3 valores próprios
      (`open`/`closed_pending_payment`/`paid`), não os 3 do contrato
      original; `guest_slot` é um campo novo, sem equivalente na
      proposta original; rate limiting não implementado nesta versão
      (evita depender de um serviço novo só pra isso).
    - **Testado**: os triggers testados diretamente no Postgres local —
      UPDATE direto em `room_bills`, insert de item de frigobar, de
      comanda e de item de comanda, cada um confirmado incrementando
      `version` e gravando um evento novo, sem tocar em nenhum código
      TypeScript de escrita. Gestão de token testada via sessão
      autenticada real (Playwright, login pela tela de verdade): gerar
      token (diálogo mostra o valor, some depois), token aparecendo como
      "Ativo" na lista, revogar um segundo token e confirmar "Revogado".
      Os 4 endpoints testados via `curl` com o token real gerado: `/rooms`
      (200 com token válido, 401 sem token); `/stay-accounts` (carga
      inicial com `snapshot_id`/`sync_cursor`, incluindo uma conta paga
      com itens de frigobar e bar reais); `/stay-accounts/{id}`; `/changes`
      (vazio antes de uma mudança de teste, mostrando a mudança certa
      logo depois, com `next_cursor` avançando); token revogado → 401;
      conta inexistente → 404; `limit` inválido → 400. `openapi.yaml`
      validado com `js-yaml` (um erro de sintaxe real encontrado e
      corrigido: um `:` dentro de uma descrição sem aspas quebrava o
      parser). `npm run build`/`eslint` limpos. Migrations aplicadas em
      local e produção; nenhum dado de teste (tokens, mudanças
      provocadas) deixado nos bancos depois.
52. **Parte 45 — Contas identificadas pela dupla suíte/hóspede (não mais
    "saída/chegada de hoje"), correção da conta fantasma, e bug real do
    histórico de mudanças** (28-29/09/2026, feita direto em `main`, pós
    parte 44; motivada por um caso real reportado pelo proprietário —
    "Fernanda Raquel Carvalho" aparecendo simultaneamente nas contas das
    Suítes 1, 3 e 5, e três suítes com 3 contas em vez de 2 — analisado a
    fundo com dados reais de produção antes de qualquer mudança, depois
    de uma primeira correção pontual ter sido proposta e substituída, a
    pedido do proprietário, por esta mudança de modelo mais profunda):
    - **Dois bugs reais confirmados na investigação**: (1) o frigobar
      lançado num checklist decidia a conta certa **adivinhando pelo tipo
      de serviço do dia** (`task.task_type === "preparacao" ? "saida_hoje"
      : "unica"`, em `checklist-detail.tsx` e no `page.tsx` do checklist da
      camareira) — mas a divisão de conta (Parte 43) pode acontecer em
      **qualquer** tipo de serviço (ex.: "Somente Chegada"), não só
      "Saída com Chegada"; nesses casos, a suposição "unica" criava uma
      terceira conta vazia à toa, já que a conta 'unica' de verdade tinha
      sido relabeada pra 'saida_hoje'. (2) quando um hóspede é **movido de
      suíte dentro da própria Stays** antes do check-in (reparado pelo
      mesmo número de reserva aparecendo em duas suítes diferentes),
      `syncRoomBillForActiveReservation` criava certinho a conta na suíte
      nova, mas nunca era chamada de novo pra suíte antiga (só rodava
      quando havia uma reserva ativa pra aquele dia) — a conta órfã da
      suíte antiga ficava presa pra sempre, mostrando o nome do hóspede
      que já não estava mais lá.
    - **Mudança de modelo, a pedido do proprietário**: em vez de reformar
      o esquema do banco (o par `guest_slot` 'saida_hoje'/'chegada_hoje'
      continua existindo, por baixo dos panos, exatamente como
      implementado na Parte 42 — decisão deliberada de não reescrever o
      schema numa mudança já grande o bastante, já que o par já cobre
      exatamente as mesmas garantias que o modelo novo pede), a mudança
      real foi de **postura**: o nome do hóspede (`guest_name_hint`) deixou
      de ser um "apelido" opcional só usado numa suíte dividida — agora é
      preenchido automaticamente para **toda** conta (inclusive uma
      estadia contínua comum, `guest_slot = 'unica'`) assim que a
      sincronização souber quem é, e vira a forma **primária** de
      identificar cada conta em toda tela — "Suíte N — Nome do Hóspede",
      no lugar de "Suíte N — saída de hoje"/"chegada de hoje" (esse texto
      só continua aparecendo como *fallback*, quando o nome ainda não foi
      resolvido). Novo helper compartilhado
      `src/lib/room-bill-label.ts` (`roomSlotLabel`), usado por
      `consumo-quartos-panel.tsx` (camareira) e `frigobar-rooms-panel.tsx`
      (admin); `comanda-form.tsx` tem sua própria versão equivalente (tipo
      `RoomOption`, ligeiramente diferente).
    - **`syncRoomBillForActiveReservation` (stays-sync.ts) reescrita**: (1)
      passou a **sempre preencher o nome do hóspede**, não só o número da
      reserva — inclusive fazendo backfill do nome numa conta 'unica'
      comum que já tinha o número da reserva mas nunca tinha resolvido o
      nome (contas de antes de o campo ser levado a sério), e tentando
      preencher também o nome de **quem está saindo** ao relabear pra
      'saida_hoje' (usando a reserva de checkout do dia, só quando bate
      exatamente com o número já gravado na conta — evita atribuir nome
      errado por engano). (2) Passou a **rodar sempre, mesmo sem nenhuma
      reserva ativa pra suíte naquele dia** (antes só rodava dentro de
      `if (activeReservation)`) — é essa mudança que permite detectar e
      limpar a conta órfã do bug (2): se a suíte tem uma conta
      'chegada_hoje' cujo número de reserva não bate com a reserva ativa
      de hoje (ou não há reserva ativa nenhuma), e essa conta **ainda está
      zerada** (nenhum frigobar ou item de comanda lançado —
      `billHasAnyConsumption`, nova função auxiliar), ela é apagada
      sozinha; se já tem consumo lançado, fica intacta e visível em
      "Consumo por quartos" até alguém fechar manualmente — nunca apaga
      dinheiro de verdade sem decisão humana (mesmo critério já
      estabelecido no projeto, ver "Convenções e decisões importantes").
    - **Frigobar do checklist não adivinha mais**: nova função
      `resolveAutoMinibarGuestSlot(supabase, roomId)`
      (`src/lib/room-bills.ts`) — olha as contas não-pagas que já existem
      pra suíte (nenhuma suposição sobre o tipo de serviço do dia) e
      resolve por prioridade: 'saida_hoje' (se existir) > 'unica' (se
      existir) > 'chegada_hoje' (se for a única, ex.: suíte que estava
      vaga recebendo o primeiro hóspede) > 'unica' nova, só se a suíte
      realmente não tiver conta nenhuma ainda. Chamada uma vez pela página
      do checklist (`(camareira)/tarefas/[taskId]/page.tsx`) e passada como
      prop `minibarGuestSlot` pra `ChecklistDetail`, que não decide mais
      isso sozinho.
    - **API de consumos ganhou o nome do hóspede**: `guest_name` novo em
      `IntegrationAccount` (`src/lib/integration/stay-accounts.ts`,
      `openapi.yaml`, `MAPEAMENTO-E-LIMITACOES.md`, `exemplos/*.json`) —
      o proprietário dispensou explicitamente a cautela original de não
      expor nome de hóspede (documentada desde a Parte 44/PRD) por não
      considerar isso um dado sensível/crítico; a tríade suíte + hóspede +
      `reservation.stays_id` passou a ser, também pro lado do sistema
      financeiro, a forma de identificar cada conta.
    - **Bug real incidental, descoberto testando esta parte**: os gatilhos
      do histórico de mudanças (Parte 44) não eram `security definer` —
      passava despercebido porque uma mudança feita pelo **admin** (que
      tem policy de UPDATE em `room_bills`) disparava o gatilho
      normalmente, mas uma mudança feita pela **camareira** (sem policy de
      UPDATE direta em `room_bills`, só via funções `security definer`
      específicas) fazia o UPDATE interno de
      `bump_parent_bill_direct`/`bump_parent_bill_via_comanda` combinar
      **zero linhas** sob RLS — sem erro nenhum, mas também sem nunca
      disparar o gatilho de `version`/log. Como a esmagadora maioria dos
      lançamentos de frigobar/comanda do dia a dia é feita por camareiras,
      isso deixava o histórico de mudanças incompleto na prática — o
      problema exato que a Parte 44 tinha sido desenhada pra eliminar.
      Corrigido em `log_room_bill_change_event`/`bump_parent_bill_direct`/
      `bump_parent_bill_via_comanda` (migration
      `049_change_log_trigger_security_definer.sql`), aplicada em local,
      produção e homologação.
    - **Limpeza pontual em produção**: 4 contas fantasma/órfãs confirmadas
      zeradas (Suítes 1, 3 — duas — e 10) apagadas diretamente; a conta
      "chegada de hoje" órfã da Suíte 5 (outra reserva de Fernanda, dias
      atrás) e a conta "única" fantasma da mesma suíte **já tinham
      consumo real lançado** entre a análise e a correção — deixadas
      intactas de propósito, precisam ser fechadas manualmente pela
      camareira como qualquer outra conta (agora aparecem com o nome da
      hóspede, não mais anônimas).
    - **Testado**: os 4 cenários da função reescrita (órfã zerada →
      apagada; órfã com consumo → preservada; conta antiga → divide
      corretamente; conta já certa sem nome → só preenche o nome)
      simulados diretamente contra o banco local, com reservas fabricadas
      (sem depender da API real da Stays), via uma rota de API temporária
      — removida depois. `resolveAutoMinibarGuestSlot` testada com sessão
      real de camareira, confirmando resolver 'saida_hoje' numa suíte com
      "Somente Chegada" + divisão simultânea (o cenário exato do bug
      original). Rótulo "Suíte N — Nome" confirmado nas 3 telas (Consumo
      por quartos da camareira e do admin, seletor de suítes da comanda)
      via sessão real. O bug do histórico de mudanças confirmado e
      corrigido comparando o comportamento antes/depois via sessão real de
      admin e de camareira (`version`/evento não avançavam pra camareira
      antes da correção; avançam depois). `npm run build`/`eslint`
      limpos. Nenhuma fixture de teste deixada nos bancos depois.
    - **Complemento no dia seguinte, pedido pelo proprietário depois de ver
      a tela em produção**: as listas de comanda ("Comanda" da camareira e
      "Lista de comandas do bar" do admin) também passaram a mostrar
      "Suíte N — Nome do hóspede" (antes só mostravam "Suíte N", sem
      nenhuma referência ao hóspede) — `getActiveComandas`/
      `getInactiveComandas` (`src/lib/actions/comandas.ts`) passaram a
      trazer `guest_slot`/`guest_name_hint` da conta junto (join já
      existente com `room_bills`, só precisou pedir as duas colunas a
      mais), reaproveitando o mesmo `roomSlotLabel` compartilhado.
    - **Investigação do caso real que motivou a Parte 45** (Fernanda
      Raquel Carvalho aparecendo em mais de uma suíte): confirmado que
      **não era mais um bug** depois da correção — são duas reservas
      genuinamente diferentes (números de reserva da Stays distintos),
      quase certamente a mesma hóspede repetindo visita em datas
      diferentes. Nada foi apagado por causa disso — apagar uma conta só
      porque duas contas têm o mesmo nome destruiria consumo real.
    - **Backfill pontual em produção**: 8 contas que já tinham o número da
      reserva carimbado (de antes desta parte existir) mas nunca tinham
      tido o nome resolvido — buscado o nome de cada uma direto na API da
      Stays (mesmo truque de rota de API temporária, sem escrever nada
      via ela) e gravado direto via SQL. **Três contas antigas** (duas na
      Suíte 5, uma na Suíte 4) têm consumo real lançado mas nunca tiveram
      nenhum número de reserva capturado (de antes da Parte 43 existir) —
      pra essas, não há como descobrir o nome automaticamente; continuam
      mostrando só "Suíte N"/"(saída de hoje)" até serem fechadas
      manualmente pela camareira, o que já era esperado.
    - **Complemento pedido no dia seguinte, com print da tela**: a limpeza
      automática (`cleanupStaleBills`, dentro de `syncRoomBillForActiveReservation`)
      até aqui só cobria a conta "chegada de hoje" órfã de uma troca de
      suíte — uma conta comum (`unica`) ou "saída de hoje" (`saida_hoje`)
      cuja reserva já tinha simplesmente **encerrado** (checkout já
      passado, sem chegada no mesmo dia — o padrão mais comum de todos,
      "Somente Saída") nunca era revisitada, então nunca era limpa,
      mesmo zerada. Exemplo real que expôs isso: a reserva de "Maria
      Leal" (Suíte 1) tinha feito checkout sem nenhum consumo, mas a
      conta continuava lá, dando a impressão de que precisava ser fechada
      manualmente pela camareira — sem necessidade nenhuma, já que não
      há nada a cobrar.
    - **Correção**: extraída uma função só,
      `cleanupStaleBills(supabase, roomId, activeReservationId)`, chamada
      **sempre**, logo no início de `syncRoomBillForActiveReservation` —
      varre **todas** as contas não-pagas da suíte (não só
      "chegada de hoje") e apaga qualquer uma cujo número de reserva não
      seja o da reserva ativa de hoje e que esteja zerada; contas com
      número de reserva ainda não carimbado (`stays_reservation_id` nulo)
      nunca são tocadas (não há como saber se "acabaram" sem esse
      número). Isso tornou o bloco específico de limpeza da
      "chegada de hoje" órfã (que já existia) redundante — removido, já
      coberto pela varredura genérica, que roda antes de qualquer outra
      decisão da função.
    - **Testado**: 4 cenários fabricados (conta comum zerada sem reserva
      ativa → apagada; "saída de hoje" zerada sem reserva ativa → apagada,
      o cenário exato da Maria Leal; conta com consumo real sem reserva
      ativa → preservada; conta zerada que É a reserva ativa de hoje →
      preservada) via rota de API temporária, removida depois — os 4
      bateram exatamente com o esperado.
    - **Aplicado direto em produção**: calculada a reserva ativa de hoje
      de cada suíte com dados reais da Stays (mesma rota temporária), e
      confirmado que só 1 conta em toda a produção se qualificava pra
      essa limpeza agora — a própria conta da Maria Leal — apagada com a
      mesma checagem de segurança (zerada) embutida na consulta.
53. **Parte 46 — Conta de quem sai não pode ser apagada no mesmo dia, e
    troca de suíte tira a conta antiga do seletor de comandas**
    (29/09/2026, feita direto em `main`, pós parte 45; correção pedida
    pelo proprietário depois de ver, em produção, a conta de Hudson Lima
    (Suíte 10, saindo no mesmo dia em que se mudou pra Suíte 3) sumir
    sozinha da tela "Consumo por quartos"): a regra da Parte 45
    (`cleanupStaleBills`) apagava sozinha qualquer conta zerada cuja
    reserva não fosse mais a ativa da suíte **no mesmo dia** em que isso
    acontecesse — certa pra uma conta de dias atrás (caso "Maria Leal"),
    mas errada pro dia exato do check-out: o hóspede pode continuar na
    pousada consumindo (ex.: bar da piscina) depois de já ter saído da
    suíte, então a conta dele precisa continuar existindo até a camareira
    fechá-la/pagá-la, ou até o **dia seguinte** ser apagada sozinha (só
    então, e só se continuar zerada). A mesma regra vale tanto pra quem
    sai de vez quanto pra quem troca de suíte (fica na pousada, só muda de
    quarto) — nos dois casos, a suíte antiga não pode sumir no mesmo dia.
    - **`cleanupStaleBills`** ganhou um segundo parâmetro,
      `checkingOutReservationId` (a reserva que faz check-out **hoje**
      nessa suíte, já calculada no loop de `syncStaysPlanning`) — uma
      conta cujo número de reserva bate com esse valor nunca é apagada,
      mesmo zerada, mesmo que não seja mais "a reserva ativa" da suíte
      (porque uma reserva nova está chegando no lugar). Só no dia
      seguinte, quando essa reserva deixar de ser "o checkout de hoje"
      desta suíte, ela volta a ser candidata à limpeza automática de
      sempre (zerada → apagada; com consumo real → nunca apagada,
      continua precisando de fechamento manual).
    - **Troca de suíte tira a conta antiga do seletor de "novo pedido" de
      comanda**: pedido explícito do proprietário — uma vez que o hóspede
      já tem reserva ativa em **outra** suíte hoje, qualquer comanda nova
      dele deve ser lançada na suíte nova, não mais na antiga (só a suíte
      nova aparece como opção). Nova coluna
      `room_bills.available_for_new_orders` (migration
      `050_room_bill_relocation_guard.sql`, padrão `true`) — a conta
      continua existindo e visível normalmente em "Consumo por quartos"
      (fechar/pagar), só sai do seletor de comanda. Detectado em
      `syncStaysPlanning` (`stays-sync.ts`): um mapa novo,
      `arrivingClientToRoomToday` (cliente → suíte em que ele chega hoje,
      calculado uma vez por sincronização a partir das mesmas reservas já
      buscadas), permite comparar o `_idclient` de quem sai de uma suíte
      hoje contra quem chega em **outra** suíte hoje — se bater, a conta
      da suíte antiga (identificada pelo número da reserva de saída) é
      marcada `available_for_new_orders = false`. Quem sai de vez (sem
      reserva nova em nenhuma outra suíte) não é afetado — a conta dele
      continua aparecendo no seletor normalmente, já que ele pode
      continuar na pousada e querer pedir algo antes de ir embora de
      verdade. `getRoomsForComandaSelector` (`comandas.ts`) passou a
      filtrar por essa coluna; se uma suíte só tem contas marcadas assim
      (o hóspede se mudou, ainda sem consumo novo na suíte nova), ela
      simplesmente não aparece no seletor — diferente de uma suíte sem
      conta nenhuma, que continua oferecendo a opção de criar uma 'unica'
      nova na hora. Frigobar não foi tocado (é sempre por checklist da
      própria suíte sendo limpa, não por um seletor entre suítes — regra
      não se aplica).
    - **Nenhum dado perdido em produção**: a conta de Hudson Lima que
      tinha sumido da Suíte 10 já estava, de fato, zerada no momento em
      que a versão anterior da regra a apagou (confirmado antes desta
      correção) — não havia frigobar nem comanda lançados nela, então não
      houve perda de consumo real, só a violação da regra "nunca no mesmo
      dia" (sem consequência financeira neste caso específico).
    - **Testado**: 4 cenários fabricados via rota de API temporária contra
      o banco local, sem depender da API real da Stays (mesmo padrão já
      usado nas partes anteriores) — (1) troca de suíte: conta da suíte
      antiga sobrevive no mesmo dia E fica `available_for_new_orders =
      false`; (2) saída de vez (sem troca): conta sobrevive no mesmo dia E
      continua `true` (selecionável); (3) conta antiga de verdade (checkout
      de dias atrás), zerada: apagada sozinha, confirmando que o
      comportamento da Parte 45 não regrediu; (4) conta antiga com consumo
      real: nunca apagada. Confirmado também, via sessão autenticada real
      (mesma técnica de sempre — login local + cookie `sb-127-auth-token`),
      que `getRoomsForComandaSelector` deixa de oferecer a suíte antiga do
      cenário (1) como opção, oferece a suíte nova normalmente, e continua
      oferecendo a suíte do cenário (2) sem nenhuma mudança — tudo
      removido do banco local depois. `npm run lint`/`npm run build`
      limpos. Migration aplicada em produção.
54. **Parte 47 — Nome do hóspede na coluna "Saídas" de Chegadas & Saídas**
    (30/09/2026, feita direto em `main`, pós parte 46; pedido do
    proprietário pra igualar a coluna "Saídas" à coluna "Chegadas", que já
    mostrava o nome do hóspede): até aqui `daily_departures` só guardava a
    existência da linha (a suíte com saída prevista) — nenhum campo de
    nome, diferente de `daily_arrivals.guest_name`, já sincronizado desde
    a Parte 13.
    - **Nova coluna `daily_departures.guest_name`** (migration
      `051_daily_departures_guest_name.sql`, nullable — texto livre; ao
      contrário de `daily_arrivals.guest_name`, que é `not null`, aqui
      fica anulável porque uma saída cadastrada manualmente sem reserva
      da Stays por trás pode legitimamente não ter nome nenhum).
      `syncStaysArrivalsDepartures` (`stays-sync.ts`) passou a resolver o
      nome de quem está saindo com a mesma `resolveGuestName`/cache já
      usada pras chegadas, gravando no insert de uma saída nova e também
      fazendo *backfill*/correção numa saída já existente sem nome (ou com
      nome desatualizado) — sempre respeitando `stays_locked`, igual a
      todo campo sincronizável do projeto.
    - **Telas**: `Suíte N · Nome` nas duas telas de leitura (admin em
      `/chegadas-saidas/gerenciar`, camareira em `/chegadas-saidas`),
      mesmo formato já usado pra chegadas — cai pra só `Suíte N` quando o
      nome ainda não foi resolvido (`guest_name` nulo). O formulário
      manual "Nova saída"/"Editar saída" do admin
      (`arrivals-departures-panel.tsx`) ganhou um campo "Nome do hóspede"
      (opcional, ao contrário do de chegada que é obrigatório) —
      `createDeparture`/`updateDeparture`
      (`src/lib/actions/arrivals-departures.ts`) passaram a gravá-lo, com
      `updateDeparture` só travando a sincronização (`stays_locked`)
      quando o nome de fato mudou, mesmo padrão já usado por
      `updateArrival`.
    - **Bug de ambiente encontrado e corrigido no meio do teste, não
      relacionado a esta parte**: o gateway local do Supabase (Kong/Auth,
      porta 54321) estava respondendo "Empty reply from server" — mesma
      categoria de falha já registrada como pendência na Parte 41, mas
      desta vez isolada a dois containers específicos
      (`supabase_auth`/`supabase_kong`), com `supabase_vector` preso num
      loop de reinício. Resolvido com `docker restart` nesses dois
      containers (mais simples que o `net stop winnat`/`net start winnat`
      já documentado pra um sintoma parecido mas de causa diferente,
      porta recusada pelo Windows) — o login via password grant voltou a
      funcionar normalmente depois. `supabase_vector` continuou
      reiniciando sozinho sem impedir o teste (não é usado por
      autenticação/dados, só telemetria) — não investigado a fundo por
      não ser bloqueante.
    - **Testado**: sessão autenticada real (login local + cookie
      `sb-127-auth-token`) confirmou "Suíte 1 · Teste Saída Nome" nas duas
      telas (admin e camareira) com uma linha fabricada; depois, a função
      de sincronização rodada de verdade contra a API real da Stays (via
      rota de API temporária, removida depois) confirmou as 3 suítes reais
      com saída hoje recebendo o nome certo (Nelson Guimaraes, Steffany
      Figueiredo, Leticia De Moraes Tavares) — exatamente as que
      apareciam em branco no print que motivou o pedido. `npm run lint`/
      `npm run build` limpos. Migration aplicada em produção; sincronização
      real rodada em produção logo após o deploy do código novo, pra já
      preencher os nomes das saídas de hoje sem esperar o próximo ciclo
      automático do cron.
55. **Parte 48 — Fotos numa ocorrência de manutenção** (30/09/2026, feita
    direto em `main`, pós parte 47; pedido do proprietário depois de ver o
    campo de ocorrências do checklist da camareira e querer uma forma mais
    prática de registrar o problema do que só escrever uma descrição — a
    camareira usa celular Android (Xiaomi/Samsung), o admin usa iOS;
    analisado antes de implementar, com alternativas mais simples
    apresentadas caso a solução completa não fosse viável — ver histórico
    da conversa pro raciocínio completo):
    - **Nova tabela `daily_room_task_occurrence_photos`** (migration
      `052_occurrence_photos.sql`) — uma ocorrência pode ter **várias**
      fotos (sem limite), cada uma como uma linha própria
      (`occurrence_id`, `storage_path`, `uploaded_by`). Foto e descrição
      continuam **as duas opcionais e independentes** (a camareira pode
      usar uma, outra, ou as duas) — só a categoria continua obrigatória,
      como já era. As fotos **nunca são apagadas automaticamente**, nem
      quando a ocorrência é resolvida pelo funcionário de manutenção —
      viram parte do histórico permanente daquela tarefa (só somem se a
      camareira apagar a foto ou a ocorrência inteira antes de liberar a
      suíte).
    - **Bucket de armazenamento privado** (`occurrence-photos`, criado via
      `insert into storage.buckets` na própria migration — primeiro uso de
      Supabase Storage neste projeto, que até aqui nunca guardava nenhum
      arquivo enviado por usuário) — nunca público; a leitura de uma foto
      sempre passa por uma **URL assinada gerada na hora pelo servidor**
      (válida por 1h, nunca persistida), mesmo espírito já usado pro PDF
      de recibo (gerado sob demanda). **Todo acesso ao arquivo em si
      (upload e leitura) passa pelo client admin/service-role dentro de
      Server Actions** (`src/lib/actions/occurrence-photos.ts`,
      `src/lib/occurrence-photos.ts`) — decisão deliberada que evita
      precisar de nenhuma policy de `storage.objects`: a autorização de
      quem pode subir/ver a foto é conferida contra a tabela de metadados
      (`daily_room_task_occurrence_photos`, com RLS normal espelhando o
      acesso já existente à ocorrência) antes de tocar no arquivo.
    - **Compressão no navegador antes do envio**: `src/lib/image-compression.ts`
      (`compressImageForUpload`) usa só `createImageBitmap`/`<canvas>`
      nativos do navegador (sem nenhuma biblioteca nova) pra reduzir a
      foto (redimensiona pro máximo de 1600px no lado maior, reencoda em
      JPEG qualidade ~0.72) antes de enviar — importante com sinal de
      internet fraco e pra não estourar o limite de 5MB por arquivo do
      bucket. Se a compressão falhar por qualquer motivo, envia o arquivo
      original sem travar o registro da ocorrência.
    - **Fluxo na tela da camareira** (`checklist-detail.tsx`): a mesma
      seção "Ocorrências Manutenção" ganhou um botão "Adicionar foto(s)"
      (`<input type="file" accept="image/*" multiple>`, sem o atributo
      `capture` de propósito — assim o celular oferece tanto "Câmera"
      quanto "Galeria", deixando a camareira tirar uma foto na hora ou
      escolher uma já tirada) com pré-visualização das fotos escolhidas
      antes de enviar (removível uma a uma). Como a foto só pode ser
      anexada a uma ocorrência que já existe (chave estrangeira), o botão
      "Registrar" agora: (1) cria a ocorrência (`addOccurrence` passou a
      devolver o `occurrenceId`); (2) comprime e envia as fotos escolhidas
      pra ela (`uploadOccurrencePhotos`); (3) limpa o formulário. Se o
      envio das fotos falhar depois de a ocorrência já ter sido criada, a
      ocorrência (com categoria/descrição) permanece registrada mesmo
      assim — só um aviso é mostrado. Ocorrências já registradas mostram
      miniaturas clicáveis (abrem a foto em tamanho real numa aba nova) com
      botão de apagar individual, enquanto a suíte não for liberada.
    - **Funcionário de manutenção** (`occurrence-work-list.tsx`) e a
      **visão somente-leitura do admin** (`/dashboard/tarefas/[taskId]`,
      reaproveita o mesmo `ChecklistDetail`) passaram a mostrar as mesmas
      miniaturas — é o objetivo principal do pedido: o funcionário
      reconhecer visualmente o problema sem depender só da descrição
      escrita. As telas de navegação separadas do admin
      (`/ocorrencias`, `/ocorrencias/historico`) não foram alteradas
      (fora do escopo pedido) — o histórico de fotos já fica garantido
      via a visão por tarefa do admin, que nunca deixa de mostrar a
      ocorrência (resolvida ou não).
    - **Bug real pré-existente, encontrado testando esta parte** (não
      introduzido por ela): nunca existiu uma policy de RLS de **DELETE**
      pra camareira em `daily_room_task_occurrences` — só existiam
      select/insert. O botão "X" de apagar uma ocorrência inteira sempre
      falhou silenciosamente (a "linha" simplesmente não existia sob RLS
      pra a camareira mesmo sendo dona da tarefa; o `DELETE ... WHERE ...`
      combinava 0 linhas, sem erro nenhum — mesma categoria de bug já
      registrada em "Convenções e decisões importantes": checar `.error`
      não ajuda quando o problema é RLS aceitando silenciosamente 0 linhas
      afetadas). Corrigido com a policy `drto_camareira_delete` (mesma
      migration `052`), espelhando exatamente a condição já usada pelas
      policies de select/insert da mesma tabela. Descoberto porque
      `removeOccurrence` (que passou a também limpar os arquivos de foto
      da ocorrência) foi testado ponta a ponta e a ocorrência continuava
      visível depois do clique — investigação revelou a policy ausente.
    - **Testado**: fluxo completo via sessão autenticada real (Playwright,
      login pela tela de verdade — três contas: a camareira de teste já
      existente, "admin", e uma conta de manutenção criada só pra este
      teste e apagada depois) contra o `next dev` local, com o bucket
      criado de verdade no Supabase local via Docker — registrar uma
      ocorrência com descrição + 2 fotos reais (upload de arquivo de
      verdade, não simulado); confirmado que as miniaturas aparecem nas
      três telas (camareira, funcionário de manutenção, admin) e que a URL
      assinada de uma das fotos responde `200` de verdade (não é um link
      quebrado); apagar 1 foto das 2 (confirmado tanto na tela quanto no
      banco — a linha E o arquivo no armazenamento somem juntos, sem
      sobrar nenhum órfão); apagar a ocorrência inteira (só depois de
      corrigir o bug da policy acima) confirmado zerando ocorrência, foto
      e arquivo de armazenamento ao mesmo tempo. `npm run lint`/
      `npm run build` limpos. Fixtures (tarefa de teste, conta de
      manutenção de teste, fotos de teste) removidas do banco local depois.

56. **Parte 49 — Módulo Contábil e Compras (branch `feature/compras`,
    mesclada em `main` em 17/10/2026)**: tudo que envolve dinheiro, estoque e
    contabilidade, planejado em 7 levas + correções pedidas pelo proprietário.
    Requisitos, decisões, testes e histórico completos: **`PRD_compras&contabil.md`
    (seções 22 a 32)**; deploy/rollback: **`PLANO_DEPLOY_PRODUCAO.md`**. Resumo:
    - **Plano de contas contábil + partidas dobradas** (`ledger_accounts`,
      `ledger_entries`, `ledger_entry_lines` com `cost_item_id`/`cost_center_id`):
      lançamento sempre via `post_ledger_entry`/`reverse_ledger_entry` (núcleo
      `*_core` sem checagem de usuário, usado por gatilhos). Estorno cria linhas
      espelhadas; nenhum relatório filtra por status (os estornos se anulam).
    - **Motor de lançamentos por GATILHO no banco** (migration 078; "gatilho pra
      nenhum ponto de escrita esquecer"): compra/despesa (TS, `postExpenseLedgerEntry`),
      movimento de estoque (`post_inventory_movement_ledger`: consumo de bar/frigobar,
      baixa manual, perda, ajuste de inventário) e conta da suíte
      (`post_room_bill_ledger`: fechar = receita + taxa de serviço, reabrir = estorno,
      pagar = caixa/banco). Estoque é CENTRALIZADO (contas 1.04–1.07); o centro de
      custo vem de onde o item é consumido (`inventory_movements.consumption_center_id`)
      ou, na compra marcada "Para o café da manhã", do próprio lançamento.
    - **Cadastro de produtos** (= item de custo `is_product` + item de estoque ligado;
      unidades e conversões, validade por lote, FIFO de vencimento) e **Cadastro de
      despesas** (itens de custo sem estoque). **Rateio entre centros e conta do plano
      de contas são definidos SÓ nos cadastros** (`cost_item_centers` = fonte única,
      editável também no Demonstrativo de Custos); nunca digitados na compra/despesa.
      Linha de compra/despesa exige produto/despesa JÁ cadastrado (servidor recusa);
      só o admin cadastra novos (dentro do lançamento abre o cadastro completo). A IA
      de leitura de nota só enquadra em produto existente.
    - **Compra e Despesa são telas separadas** (`/compras/nova`, `/despesas/nova`; mesmo
      `ExpenseForm` com `kind`). Estoque: baixa (pergunta destino), inventário,
      previsão de estoque, quebra de estoque, validade.
    - **Demonstrativos e Relatórios** (`/contabil/demonstrativos`): Demonstrativo de
      despesas e de Custos (lidos do livro), Balancete analítico/sintético, Livro
      Diário, Razão, Caixa e bancos — todos com período e exportação CSV/XLSX/RTF/PDF
      (`src/lib/report-export.tsx` + `exportReport`, XLSX via `write-excel-file`).
    - **Menus**: admin = Módulo operacional / Módulo Contábil / Sincronização /
      Integração / Usuários / Questões e Respostas. **Novo papel `gerente_operacional`**
      (acesso em camadas: proxy com lista de telas, políticas `is_admin_or_gerente()`
      só no necessário, Server Actions sensíveis com `requireRole`).
    - **Lições**: (1) `supabase/schema.sql` pode estar defasado de migrations
      posteriores — ao extrair uma função dele, confira a última migration que a
      redefine (aconteceu com `create_movement_from_expense_item`); (2) enum novo =
      migration separada; (3) `.next` apagado com o dev server ligado dá 500 em tudo —
      pare o servidor antes; (4) no Windows, `git mv` falha se o dev server está
      observando a pasta; (5) heredoc com crases/aspas no Bash tool quebra — gerar
      scripts de edição com a ferramenta Write.
    - **Deploy**: migrations 053–082 rodadas à mão na produção ANTES do código
      (`supabase/producao/`); ponto de retorno = tag `producao-antes-modulo-contabil`.

57. **Parte 50 — Camareira revisora** (01/11/2026, branch `feature/camareira-revisora`;
    requisitos e decisões em `PRD_camareira_revisora.md`): "Liberar suíte" não conclui mais o serviço —
    vai para `aguardando_revisao`; outra camareira revisa item a item (completo/incompleto, frigobar
    incluso); incompleto → `aguardando_correcao`/`em_correcao` com a executora; só então `concluido`.
    Tudo via funções `security definer` (migrações 083/084). Admin/gerente dispensam a revisão.
    Comissão: +1 serviço para a revisora (revisão não dispensada). "Suítes vagas e limpas" não muda de
    código: só `concluido` vale como limpa. Frigobar fechado/pago na correção: aviso, sem alterar
    consumo. Migrações rodadas à mão na produção ANTES do código (`supabase/producao/04` e `05`).
    Histórico tem botão "Exportar CSV" da tabela de serviços (`service-log-export-button.tsx`).

58. **Parte 51 — Calendário de reservas - Stays** (02/11/2026, direto em `main`): tela só de consulta
    em `/dashboard/calendario-stays` (menu do Resumo operacional; admin e gerente), que reproduz o
    "Calendário Geral" da Stays — suítes nas linhas, dias nas colunas, barras coloridas por origem com o
    nome do hóspede e código de situação (Pre/Con/Bloq; confirmada sem código; canceladas ocultas) e cartão
    ao passar o mouse/tocar (nome, origem, situação, período).
    - **Descobertas na API da Stays (testadas com dados reais)**: `GET /booking/reservations` sem `type`
      só devolve confirmadas; o parâmetro `type` aceita `reserved` (pré-reserva), `booked` (confirmada),
      `contract`, `blocked`, `maintenance` e `canceled`; bloqueios e manutenção só vêm se pedidos; o
      máximo é `limit=100` com `skip` para paginar. A origem vem de `partner.name` ("API booking.com",
      "API Decolar", "API expedia", "Website"); sem `partner` = reserva lançada à mão. Airbnb ainda não
      apareceu nos dados — mapeado por nome contendo "airbnb" (confirmar quando houver a primeira).
    - **Arquivos**: `src/lib/stays/calendar.ts` (regras puras: origem, cores, códigos, posicionamento das
      barras/faixas), `getStaysCalendarEntries` em `src/lib/stays/client.ts` (uma consulta paginada por
      tipo, a partir de ontem — mesmo cuidado da Parte 23), `src/lib/actions/stays-calendar.ts` (junta com
      `rooms.stays_listing_id`, busca nomes em grupos de 8 com cache de 10 min), e a tela em
      `src/app/(admin)/dashboard/calendario-stays/`. Sem migração. `/dashboard/calendario-stays` entrou
      na lista de prefixos do gerente em `middleware.ts`.
    - **Lição de teste**: no navegador de teste (janela em segundo plano) até `/operacional` rodou a
      ~1 quadro/s, e a captura de tela dava timeout mesmo com o JavaScript respondendo — não confundir com
      travamento da aplicação; confirmar com um contador de `requestAnimationFrame` numa página simples.
      Com o Docker reiniciado, o gateway local pode ficar sem porta (`net stop winnat` / `net start
      winnat` em terminal administrador, depois `npx supabase start`).

59. **Parte 52 — Ajustes do Calendário e do Resumo operacional** (02/11/2026): o Resumo operacional
    (`/dashboard`) ficou só com 2 cards de consulta rápida (Suítes concluídas hoje e Ocorrências Manutenção
    hoje) — saíram "Suítes no café hoje", "Comissão Suítes e Café" e "Comissão Bar" (as comissões continuam em
    "Comissões das camareiras"); "Calendário de reservas - Stays" virou o 1º item do menu. No calendário:
    suítes em ordem numérica (1…11; o banco ordena por texto e punha a 10/11 logo após a 1), bloqueio e
    manutenção sem código "(Bloq)" (só Pre e Con), Airbnb verde médio (#15803D), reserva direta amarelo
    (#EAB308) e manutenção laranja escuro (#C2410C).

60. **Parte 53 — Ticket médio de canais de venda** (02/11/2026): tela `/dashboard/ticket-medio-canais`
    (2º item do menu do Resumo operacional, SÓ admin), 11 blocos (uma suíte cada — a 1ª versão agrupava
    1; 2–5; 6–9; 10–11 supondo preço igual dentro do grupo, o que a Stays desmentiu: ex. nov/2026 suítes 6–9
    = 723/788/780/780, e 2–5 diferem em todos os meses; migração `086` troca a chave para s1…s11)
    × 5 canais (Booking, Airbnb, Expedia, Decolar, Reservas diretas) × próximos 6 meses, cada mês com 4
    colunas: diárias reservadas, preço médio cadastrado, ticket médio cobrado e variação %.
    - **Descobertas na API da Stays**: o preço por canal (a tela "Editar Preços" com seletor de canal) NÃO é
      exposto; `GET /calendar/listing/{id}?from&to` devolve só o preço base dia a dia (= venda direta/Website),
      só de hoje em diante, aceitando ~12 meses por chamada. A "correção de preço" de cada canal (Stays >
      Dashboard de Channel Managers > canal > Configurações > Financeiro; Airbnb = 38%) também não é
      exposta — por isso é digitada na tela (`channel_price_settings`, vazio = "—"; Website = 0).
      Preço do canal = preço base × (1 + %/100). A API recusa parâmetros desconhecidos e devolve 429 se
      receber muitas chamadas seguidas: sondar com pausa entre as chamadas.
    - **Preço cobrado por diária**: `price.hostingDetails.pricePeriods` (N dias a R$ X por dia, em ordem a
      partir do check-in); taxas (ISS) vêm à parte e ficam de fora; se os períodos não fecham com as noites,
      divide `_f_nightPrice` igualmente. Cada noite pertence ao dia em que começa (check-in até a véspera do
      check-out) e uma reserva que cruza o mês dá a cada mês a sua parte. Entram confirmadas, pré-reservas e
      contratos (sem canceladas/bloqueios); direta = Website + lançadas à mão; canal "outros" fica fora.
    - **Preço cadastrado**: média dos preços de cada dia do mês com preço (dias já passados do mês corrente
      não vêm da Stays, então ficam de fora), tirando antes a média entre as suítes do grupo.
    - **Código**: regras puras em `src/lib/stays/channel-stats.ts` (testadas com 14 casos), consultas em
      `src/lib/stays/client.ts` (`getStaysListingCalendar`, `getStaysReservationsForStats`),
      `syncStaysChannelStats` em `src/lib/actions/stays-sync.ts` (chamada por `syncStaysAll` e pelo cron
      diário; grava `channel_ticket_stats`), `updateChannelCorrection` em `src/lib/actions/channel-stats.ts`.
      Migração `085` (+ `supabase/producao/06-ticket-medio-canais.sql`), a rodar na produção ANTES do código.
    - **Ticket médio cadastrado (migração `087`)**: 5 colunas por mês (diárias reservadas, preço médio
      cadastrado, ticket médio cadastrado, ticket médio cobrado, variação). O ticket cadastrado soma, noite
      por noite, o preço base cadastrado das MESMAS diárias reservadas (× correção do canal ÷ diárias) e a
      variação compara cobrado × cadastrado nessa mesma base de dias (`registered_total`, `matched_nights`,
      `matched_charged` em `channel_ticket_stats`). Noites sem preço cadastrado na Stays (dias já passados
      do mês corrente) ficam fora dos dois lados desse par. Rótulo do canal: "Reservas diretas" (sem
      "(website)").
    - **Testado** com a Stays real no banco local (120 linhas; Suíte 1 em novembro: 15 diárias e preço base
      médio R$ 717,52 em 29 dias, conferidos por um cálculo independente).

61. **Parte 54 — "Resumo executivo" volta a ser menu principal** (02/11/2026): o menu que se chamava "Resumo
    operacional" (`/dashboard`) voltou a se chamar **Resumo executivo** e saiu da lista de dentro do Módulo
    operacional — agora é o 1º item do menu lateral, acima de "Módulo operacional", para admin e gerente
    operacional (`adminNav`/`gerenteNav` em `app-sidebar.tsx`). O Módulo operacional ganhou o ícone de
    lista (o painel ficou com o do Resumo executivo), perdeu `/dashboard` dos `matchPrefixes` e a tela
    `/operacional` não lista mais o Resumo. Como é item de 1º nível, a página `/dashboard` não tem mais
    "Voltar"; as telas dentro dela continuam voltando para `/dashboard`. Textos antigos "Resumo operacional"
    nas partes 32–53 deste arquivo e em PRDs referem-se a esta mesma tela.

62. **Parte 55 — Gerente operacional também vê e gerencia as "Listas operacionais"** (02/11/2026): o item
    `/checklists` (e todas as telas abaixo dele) entrou nos acessos do gerente (`middleware.ts`,
    `GERENTE_HREFS` em `operacional/page.tsx`). Para ele conseguir editar de verdade, a migração `088`
    (+ `supabase/producao/09-gerente-listas-operacionais.sql`) troca `is_admin()` por
    `is_admin_or_gerente()` nas políticas de `checklist_items`, `room_checklist_items`,
    `occurrence_categories`, `maintenance_categories`, `maintenance_items`, `rooms`, `minibar_items`,
    `poolbar_items` e `breakfast_tables` e nas funções `reorder_checklist_items`,
    `reorder_maintenance_items`, `recompute_category_schedule` e `recompute_item_schedule`. Exceção
    deliberada: apagar suíte (`rooms_admin_delete`) continua só do admin.

63. **Parte 56 — "Lançar Compra" em dois cards, pagamento por janela e cadastro automático pela IA**
    (03/11/2026): `ExpenseForm` (compra nova) abre só com (1) foto/PDF da nota e (2) `ReceiptSummaryCard`
    (`receipt-summary-card.tsx`): resumo SOMENTE de consulta da nota lida (data, fornecedor, nº, total; linhas
    com descrição/preço/quantidade e caixa "Café da manhã"), botões **Salvar** e **Inserir manualmente**.
    Competência = sempre a data da nota; sem link/QR/observações na compra (a despesa e a edição mantêm o
    formulário antigo). "Inserir manualmente" (`manualMode`) abre o formulário completo (dados da nota com
    novo campo opcional "Valor total da nota" + "Itens da compra").
    - **Salvar** abre uma janela de forma de pagamento: PIX e cartão de débito → banco; dinheiro → caixa;
      **cartão de crédito e a prazo → pendentes** (conta a pagar) e com **vencimento obrigatório nos dois**.
      Migração `089` (+ `supabase/producao/10-forma-pagamento-debito-credito.sql`, rodar SOZINHA) adicionou
      `cartao_debito`/`cartao_credito` ao enum `supplier_payment_method`; `cartao_corporativo` ficou só como
      legado. `isPendingPaymentMethod` (`payment-method.ts`) decide pendente/vencimento em `expenses.ts`;
      "Pagamentos e recebimentos" liquida com PIX/dinheiro/débito.
    - **IA**: `parseReceiptWithAI` (`receipt-ai.ts`) agora devolve por item `kind` (produto|ativo), produto
      ou bem do catálogo já cadastrado (`matched_*`), e — se não achou — categoria e nome sugeridos; também
      lista bens do catálogo de ativo e as categorias no prompt. Nunca grava.
    - **Gravação**: `createReceiptPurchase` (`receipt-purchase.ts`, papéis admin/gerente/manutenção): fornecedor
      existente ou novo, aviso de nota repetida ANTES de cadastrar qualquer coisa, enquadra cada item e CRIA o
      que faltar com o client admin (`auto-catalog.ts`): **produto novo** = categoria da IA (ou "Utensílios e
      descartáveis"), conta contábil mais usada e rateio por centro copiados dos produtos da mesma categoria,
      controla estoque, unidade "un"; **bem novo** = item de catálogo na categoria sugerida (ou "Ferramentas e
      utensílios duráveis") + bem. Isto SUBSTITUI a regra da Parte 49 de que só o admin cadastra produto novo.
      O total impresso na nota que difere da soma dos itens vira desconto/frete proporcional (`receipt-adjust.ts`,
      ignora diferença > 50%). Em seguida reaproveita `createExpense` (estoque, lançamento contábil, foto).
    - **Testado** no banco local com a gravação real (sem IA — não há `ANTHROPIC_API_KEY` local): PIX com produto
      existente (café), produto novo, bem novo, fornecedor novo e desconto de total (partidas fecham); crédito sem
      vencimento recusado; gerente com crédito pendente (→ fornecedores a pagar) e produto novo; nota repetida
      avisa; dinheiro (→ caixa) e débito (→ banco). Não testado: a leitura real pela IA e o clique nos botões
      no navegador. `parseReceiptWithAI` ainda usa o modelo `claude-sonnet-5`.

64. **Parte 57 — Limpeza adicional** (03/11/2026, direto em `main`; requisitos e decisões em
    `PRD_limpeza_adicional.md`): acréscimo de 4 itens extras (filtro do ar, topo do armário, base e espelho
    da cama) a uma tarefa de troca / saída com chegada / somente saída, no máximo 1x por semana (seg–dom) por
    suíte, feito por **duas camareiras**.
    - **Dados**: enum `checklist_type` ganhou `limpeza_adicional` (migração `090`, rodar SOZINHA); `091` cria
      `daily_room_tasks.extra_cleaning`/`second_assigned_to`/`second_claimed_at`, os 4 itens (+ vínculo a todas as
      suítes), a política `drt_camareira_select_second` e as funções `claim_extra_cleaning_second` (nova),
      `cancel_own_claimed_task`, `toggle_daily_room_task_check`, `release_daily_room_task` e `claim_review`
      (ajustadas). Produção: `supabase/producao/11` e `12`.
    - **Alocação**: `src/lib/extra-cleaning.ts` (`planExtraCleaning`, pura, 13 casos testados) + `allocateExtraCleaning`
      em `stays-sync.ts`, chamada no fim de `syncStaysPlanning` (hoje e amanhã, com ou sem `force`; também no cron).
      Teto 3 (seg–qua), 2 (qui), 3 (sex–dom); +1 quando dias anteriores seg–qui ficaram abaixo do teto; só tarefas
      pendentes sem camareira; preferência (desde 10/11/2026) somente saída > saída com chegada > troca; suítes sem limpeza adicional na
      semana anterior passam na frente. Recalcula completando vagas; nunca mexe em tarefa escolhida/iniciada.
    - **Duas camareiras**: a 1ª escolha é a `claimTask` de sempre; a 2ª (`claimExtraCleaningSecond`) define `claimed_at`
      (início) e libera o checklist, que só a 1ª vê. A 2ª cancela só a vaga; a 1ª cancela tudo e devolve ao pool.
      Revisora nunca é nenhuma das duas. Comissão e histórico contam as duas (`getServiceCountsByCamareira`,
      `getCamareiraRoster`, registro de serviços); rótulo `taskTypeLabel(tipo, extra)` ("Troca com Limpeza adicional").
    - **Telas**: nova lista em Listas operacionais → Check lists de serviços (`/checklists/limpeza_adicional`, admin e
      gerente); `SecondClaimCard` e papel de 2ª camareira em `tasks-board.tsx`; etiqueta no planejamento. Os itens extras
      vêm sempre depois dos do serviço base (`sortChecksExtrasLast`).
    - **Testado** no banco local: alocação real contra a Stays (2 suítes marcadas, idempotente) e as funções por
      sessão simulada (segunda escolha, bloqueios, início, cancelamentos, revisora). **Não testado**: cliques no navegador.
    - **Ambiente local**: o Windows reservou as portas 54040–54639 (Hyper-V), então o Supabase local não sobe nelas;
      para testar usei temporariamente portas 243xx em `supabase/config.toml`/`.env.local` (revertidos). Para voltar ao
      normal: `net stop winnat` / `net start winnat` (terminal administrador) e `npx supabase start`.

65. **Parte 58 — Compra na Feira com autocompletar e Relatório de compras** (03/11/2026, direto em `main`):
    - **Compra na Feira** (`receipt-summary-card.tsx`, modo `feira`): o nome do item completa a partir dos produtos
      cadastrados (datalist); nome novo é classificado pela IA (`previewFeiraItem`, `src/lib/actions/feira.ts`) numa
      categoria existente ao sair do campo, e a unidade da categoria aparece ao lado da quantidade. Ao salvar, o
      produto novo nasce com essa categoria e unidade (`ensureProduct` lê `product_categories.default_unit`, migração
      `092`; Alimentos = kg, demais = un — sem tela para editar a unidade ainda).
    - **Relatório de compras** (`/compras/relatorio`, admin e gerente; menu do Módulo Contábil logo abaixo de Lançar
      Compra): compras dos últimos 30 dias lidas do banco (o que está REGISTRADO), uma linha de cabeçalho (data,
      fornecedor, nº da nota) + uma por item, compras separadas por linha de meia altura. Tudo editável; "Salvar" envia só
      as compras alteradas por `savePurchaseCorrections` (reaproveita `updateExpense`: estoque e lançamento contábil
      refeitos). Item com nome novo cadastra o produto (categoria pela IA); preço/quantidade corrigidos zeram
      desconto/frete/tributos da linha. Migração `093` deixa o gerente editar/excluir compras (RLS).
    - Produção: `supabase/producao/13` e `14`. Testado no banco local (compra, correção, livro fechando em 27,00 e
      gerente via SQL); não testado no navegador nem a classificação real pela IA (sem chave local).

66. **Parte 59 — Avaliações de hóspedes (Stays)** (04/11/2026, direto em `main`, sem migração): duas telas no
    Resumo executivo (só admin): `/dashboard/avaliacoes` (todas as avaliações, com notas por item e comentários) e
    `/dashboard/avaliacoes-medias` (médias por suíte → por canal → por item; a Suíte 1 mostra no fim a média geral da
    pousada por canal e, dentro de cada canal, por item).
    - **API da Stays**: `GET /external/v1/reviews/guest` (não está na doc pública; a Stays informou o endereço).
      Exige `from`/`to` (recusa mais de 1 ano; a Stays recomenda janelas de 6 em 6 meses), pagina por `limit` (até
      100) e `page` **a partir de 0**, e devolve `reviewList` + `totalReviews`. `getStaysGuestReviews` (client.ts)
      percorre janelas de 6 meses para trás até 4 vazias seguidas, com cache em memória de 5 min (~10 s sem cache).
      Origens vistas: `bookingcom`, `airbnb`, `expedia`, `internal` (formulário da própria Stays); Decolar ainda não
      apareceu. Cada avaliação traz suíte (`apartment._id` = `rooms.stays_listing_id`), hóspede e código da reserva.
    - **Regras** (`src/lib/stays/reviews.ts`, puras): escala única 0–5 (itens do Booking vêm 0–10 e são divididos por
      2); item com 0 = "não avaliado" e fica fora das médias; itens por canal em `ITEM_DEFS`; comentários em
      `COMMENT_FIELDS`. Carregamento em `getGuestReviews` (`src/lib/actions/stays-reviews.ts`, só admin).
    - **Testado** contra a Stays real (238 avaliações de 13/01/2025 a 03/11/2026: Booking 176, Airbnb 21, Expedia 2,
      interna 39; médias conferidas). **Não testado** nas telas (Docker desligado na hora); só `tsc`/`lint`.

67. **Parte 60 — Avaliações dos hóspedes: menu, resposta, novas e assuntos pela IA** (04/11/2026, direto em `main`;
    migração `094` + `supabase/producao/15`): evolução da Parte 59. Agora admin **e gerente** veem tudo (middleware,
    `requireRole`). O item do Resumo executivo virou **"Avaliações dos hóspedes"** (`/dashboard/avaliacoes-hospedes`,
    submenu) com 3 telas: **"Avaliações: conteúdo e resposta"** (`/dashboard/avaliacoes`, ex-"Avaliações de hóspedes"),
    **"Médias..."** (`avaliacoes-medias`) e **"Assuntos citados pelos hóspedes"** (`avaliacoes-temas`).
    - **Cópia no banco**: `guest_reviews` (avaliação + notas por item + comentários + resposta) e `guest_review_topics`
      (assunto, polaridade). `syncStaysGuestReviews` (`stays-sync.ts`) importa tudo da Stays, é chamada por `syncStaysAll`
      (botões) e pelo cron diário, nunca apaga nem mexe em resposta. **"Novas"** = `first_seen_at` nos últimos 7 dias
      (a 1ª importação grava a data da própria avaliação, para o histórico não nascer todo "novo"). Mudança de conteúdo
      na Stays reenvia os comentários à IA; a comparação usa `canon()` porque o jsonb reordena chaves.
    - **Resposta**: `saveReviewReply`/`ReplyBox`, por admin ou gerente; fica **só no app** (quem e quando). A Stays tem
      `PATCH /external/v1/reviews/guest/{id}` (existe), mas os campos aceitos não são documentados e descobri-los exigiria
      alterar uma avaliação real — falta perguntar à Stays qual campo publica a resposta e se ela vai ao Booking/Airbnb.
    - **Assuntos pela IA** (`src/lib/review-topics.ts`): lotes de 15, rótulos curtos reaproveitando os já usados, só
      positivo/negativo, sem duplicar na mesma avaliação; até 40 por sincronização e botão "Ler comentários pendentes" (60).
      Tela soma "vezes citado" por polaridade. Modelo `claude-sonnet-5`. Lotes de 10, `max_tokens` 8192; se a resposta vier cortada/inválida
      (visto em produção com lotes de 15), o lote é dividido ao meio e relido, sem derrubar o resto.
    - **Médias**: o card "Média geral da pousada" (por canal e por canal×item) agora fica no topo, fora da Suíte 1.
    - **Testado** no banco local com a Stays real (238 importadas, 2ª sincronização sem reler nada, resposta gravada/
      apagada, páginas 200 para admin e gerente, gerente continua barrado no ticket médio) e a leitura pela IA com um
      servidor de mentira (a chave local é inválida): contagem, deduplicação e pendências corretas. **Não testado** com a
      IA real nem os cliques no navegador.

68. **Parte 61 — Indicadores (ADR, RevPAR, NetRevPAR, ocupação)** (05/11/2026, direto em `main`; migração `095` +
    `supabase/producao/16`; requisitos em `PRD_indicadores.md`): tela `/dashboard/indicadores` (Resumo executivo, **só admin**,
    logo abaixo de "Avaliações dos hóspedes"), com card de comissão por canal no topo, resumo das fórmulas, "Mês corrente e
    meses seguintes" e "Meses fechados" (mais recente primeiro).
    - **Dados**: `getStaysIndicatorData` (client.ts) busca em janelas de 6 meses as reservas com preço (confirmadas, pré-reservas,
      contratos) e os bloqueios/manutenção; `syncStaysIndicators` (stays-sync.ts, chamada por `syncStaysAll` e pelo cron) guarda
      por mês/canal as diárias pagas, gratuitas e a receita (`indicator_month_channels`) e por mês as noites bloqueadas e em
      manutenção (`indicator_months`). A tela só lê dessas tabelas (~0,3 s); a 1ª abertura importa todo o histórico (~30 s; histórico
      da pousada vai de jan/2024), as sincronizações seguintes refazem de 3 meses atrás a 6 à frente. Comissão: `channel_commissions`
      (um % por canal, aplicado na hora de exibir — mudar recalcula todos os meses, inclusive os fechados).
    - **Regras** (`src/lib/stays/indicators.ts`, puras, 17 casos testados): diária = dia do check-in até a véspera do check-out
      (virada de mês e check-out no dia 1º corretos); valor 0/sem preço = gratuita; bloqueio/manutenção contam 1x por suíte/dia.
    - **Divergências STR × PRD: a tela mostra as DUAS versões em colunas separadas** ("(STR)" e "(PRD)", explicado na tela e na
      pergunta 17 de "Questões e Respostas"): oferta STR = suítes × dias do mês; oferta PRD = isso − bloqueio − manutenção (RevPAR e
      NetRevPAR); ocupação comercial STR = vendidas ÷ oferta STR, PRD = vendidas ÷ (oferta − manutenção). ADR e ocupação física
      (só existe no PRD) têm uma coluna. Bloqueio/manutenção também têm colunas próprias.
    - **Testado**: regras com casos sintéticos; importação real da Stays no banco local (34 meses fechados, 7 abertos; ex. nov/2026:
      140 diárias, ADR R$ 823, RevPAR R$ 349), comissão (booking 15% → NetRevPAR menor), validação do %, sincronização parcial, e a
      página renderizada por sessão real de admin. **Não testado** nos cliques do navegador.
    - **Atualização final (05/11/2026)**: coluna **"Número de suítes"** (1 em 2024; 5 jan–set/2025; 7 out–dez/2025; 11 de jan/2026 em diante — `suitesInMonth`; o pedido dizia "janeiro de 2025" para as 11, lido como 2026) que alimenta as noites disponíveis e tudo que depende delas. **Expedia e reservas diretas não têm comissão** (diária da Expedia já é líquida; ela cobra do hóspede): o card de percentual e `saveChannelCommission` foram removidos (a tabela `channel_commissions` ficou sem uso); comissão = só o valor da Stays por reserva (Booking, Airbnb, Decolar). A regra "Expedia pelo percentual" abaixo está **superada**.
    - **Comissão (regra final, 05/11/2026)**: Booking, Airbnb e Decolar usam **só** a comissão que a Stays informa em cada reserva; a **Expedia usa sempre o percentual do card** (único campo editável) sobre toda a receita dela; os percentuais dos demais canais ficam guardados mas não são usados. A tabela mostra "Total de noites vendidas", "Total de noites disponíveis (STR/PRD)", "Receita de hospedagem" e "Comissões".
    - **Comissão real da Stays (migração `096`, `supabase/producao/17`)**: cada reserva traz `partner.commission._mcval.BRL` (valor em
      R$): existe para Booking (142 de 142 reservas testadas, ~13–20% da hospedagem), Airbnb e Decolar; na Expedia o campo vem sem valor
      e nas reservas diretas não há comissão. O app reparte esse valor entre as diárias da reserva na proporção do preço de cada uma
      (`commissionActual`/`revenueWithCommission` em `indicator_month_channels`); o percentual do card só cobre a receita **sem** valor
      informado (hoje, Expedia). Depois de rodar a migração, "Atualizar histórico completo" preenche os meses antigos.

69. **Parte 62 — Assinatura do hóspede na comanda** (07/11/2026): em pedido NOVO, "Fazer pedido" abre o resumo (itens, preços, total) com "Cancelar pedido" (zera as quantidades) e "Confirmar pedido"; este abre o quadro de assinatura (`signature-pad.tsx`) e "Enviar pedido" grava pedido + imagem PNG + data/hora do servidor na mesma transação (`submit_comanda_signed`, migração `097` / `supabase/producao/18`; colunas `bar_comandas.signature_png`/`signed_at`). A assinatura aparece em `comanda-detail-dialog.tsx` (comandas ativas e inativas, camareira e admin). Edição de comanda não pede nova assinatura. Rodar a migração ANTES do código: as listas de comanda passam a ler as colunas novas.

70. **Parte 63 — Hóspede não quis o serviço e troca antecipada** (07/11/2026; migração `098` / `supabase/producao/19`): em "Minhas suítes", arrumação/troca escolhidas ganham o botão "Hóspede não quis o serviço" (`decline_service_by_guest`: status `cancelado` + `guest_declined`). No checklist de arrumação há a caixa "troca de roupa de cama e banho a pedido do hóspede" (`bedlinen_changed`). A regra de troca (`deriveWorkType`, `derive-planning.ts`) agora recebe o histórico da estadia: o calendário é refeito a partir da última troca REALMENTE feita (troca concluída/em revisão, ou arrumação com a caixa marcada); troca cancelada, recusada ou não feita continua "devida" e o próximo dia vira troca. Sem histórico, vale o calendário original. `cancelTask`, recusa e a caixa disparam `syncStaysPlanning` via `after()` para recalcular amanhã. Rodar a migração ANTES do código (a sincronização lê as colunas novas).

71. **Parte 64 — Ajustes de status, revisão e comissão** (07/11/2026): (a) serviço recusado pelo hóspede aparece como "Cancelado a pedido do hóspede" (`taskStatusLabel`, `types.ts`) no Planejamento diário e em "Serviços nas suítes"; (b) "Dispensar revisão" saiu das telas do Resumo executivo (só consulta) e vive em Planejamento diário, no card "Serviços pendentes de revisão" (qualquer dia); (c) comissão de suítes e café mudou: parte de cada camareira = pote × % de serviços dela × nota ÷ 10 (`computeWeightedSuitesCafeCommission`) — a nota só reduz a parte de quem a recebeu, não redistribui; o total pago pode ser menor que o pote. A nota padrão passou a ser 10 (migração 099).

72. **Parte 65 — "Mês anterior" com nota editável** (07/11/2026; migração `100` / `supabase/producao/21`): o "último período" passou a se chamar "Mês anterior" (mês calendário completo; ver parte 66). Acabou o botão "Calcular": a tabela do mês anterior é calculada na hora e a coluna "Nota usada" é editável (RPC `set_commission_period_score`, guarda em `commission_statements.score` por período; sem nota gravada vale 10). Acima de cada tabela aparece o "bolo de comissão" (total se todas tivessem nota 10). PDF e e-mail usam sempre o cálculo atual.

73. **Parte 66 — Comissão pelo mês calendário** (07/11/2026; migração `101` / `supabase/producao/22`): o "mês anterior" passa a ser o mês calendário completo (01 ao último dia), sem corte no dia 25; `closedPeriodRange` simplificada. A migração move as notas já gravadas (period_end no dia 25) para o último dia do mesmo mês. SUBSTITUI o corte do dia 25 das partes 36, 37 e 65.

74. **Parte 67 — Histórico e Comissões** (07/11/2026; migração `102` / `supabase/producao/23`): no Histórico, o card "ocorrências e comissão de bar" saiu e Comissão Bar/Comissão Suítes e Café passaram para "Por camareira — serviços e comissões" (CSV junto). Em Comissões das camareiras, a estimativa do mês corrente não tem coluna de nota (mostra o bolo como se todas fossem nota 10) e há o card "Registro mensal das comissões": meses já encerrados além do mês anterior, congelados em `commission_statements` (`bar_amount`, `frozen_at`) por `getCommissionArchive` na abertura da tela (congela os meses com notas gravadas e o mês imediatamente anterior ao mês anterior). O Histórico por período calcula a comissão de suítes e café mês a mês com a nota gravada de cada mês (padrão 10). A nota de `profiles.service_quality_score` deixou de ser usada.

75. **Parte 68 — Nova regra de distribuição da limpeza adicional** (10/11/2026, sem migração): a partir da distribuição de **11/11/2026** (`EXTRA_RULES_V2_START`, `extra-cleaning.ts`): teto do dia = 3 se há até 5 suítes com serviço, 2 se de 6 a 9, 0 se mais de 9 (`dayCapV2`); acabou a folga +1 e o teto 3/2/3 por dia da semana. Ordem de prioridade dos dias: seg, ter, qua, qui, sex, dom, sáb; segunda feriado nacional (`holidays-br.ts`) começa na terça e a segunda vale como o domingo (`dayPriorityTier`). Mantidos: prioridade de quem ficou sem na semana anterior, 1 por suíte por semana; a preferência de tipo passou a ser somente saída > saída com chegada > troca. Dias anteriores a 11/11 usam a regra antiga (`planExtraCleaning`). `allocateExtraCleaning` conta as suítes com serviço por dia (sem cancelados).

76. **Parte 69 — Feriadão na prioridade da limpeza adicional** (10/11/2026): `dayPriorityTier` conta os feriados seguidos no início da semana (nacionais ou Carnaval seg–qua, `isHolidayForExtraCleaning` em `holidays-br.ts`); esses dias ficam com a prioridade do domingo e a ordem normal recomeça no primeiro dia seguinte; sábado sempre por último.

77. **Parte 70 — Revisão opcional e limpeza adicional editáveis no Planejamento diário** (10/11/2026; migração `103` / `supabase/producao/24`): `daily_room_tasks.review_required` (padrão false = revisão dispensada: `release_daily_room_task` conclui direto; se true, vai para `aguardando_revisao`) com chave por suíte na coluna "Revisão" (`set_task_review_required`, só antes de liberar; a sincronização mantém o valor se recriar a tarefa). Coluna "Limpeza adicional": chave por suíte (`set_task_extra_cleaning`, só troca/saída com chegada/somente saída ainda não escolhida) que grava `extra_cleaning_locked`; `allocateExtraCleaning` ignora tarefas travadas na sincronização parcial e só a total (`force`) as devolve ao sorteio.

77. **Parte 71 — Modelo contábil simplificado: sem estoque, compras como despesa do mês, resultado mensal por centro e importação de compras do WhatsApp** (11/11/2026; requisitos e decisões em `PRD_modelo_simplificado.md`; migrações `104` a `108` / `supabase/producao/25` a `30`): SUBSTITUI o modelo da Parte 49 para o resultado. Vigência 01/11/2026.
    - **Decisões do proprietário**: nada de controle de estoque (baixa, inventário, previsão, quebra, validade, lista de compras e avisos saíram dos menus; o código e as rotas antigas ficam, escondidos, para remoção definitiva depois de 1–2 meses estáveis). Tudo o que se compra vira despesa do mês; data da compra = data do pagamento (sem compra a prazo). Ativo permanente só se valor ≥ R$ 1.200 **e** vida útil > 12 meses (ambos editáveis em `expense_settings`), controlado no inventário `/ativo-permanente`, sem depreciação. O consumo de bar/frigobar deixou de lançar custo (migração 107 deixa os gatilhos `post_inventory_movement_ledger` e `post_room_bill_ledger` como no-op; o livro de partidas dobradas virou só histórico). Integração com o sistema financeiro, API do banco e conciliação ficam para outra etapa.
    - **Tabelas novas** (nada do modelo velho foi alterado): `result_centers` (hospedagem, bar, cafe, frigobar), `expense_categories` (15 categorias iniciais; `consumption_days` = prazo de consumo; `rule` = fixo | alimentos | bebidas | nao_alocavel), `expense_category_centers` (percentuais da regra "fixo"), `ingredients` (rateio bar × café), `expense_settings` (linha única: limite do ativo, vida útil mínima, janela de 30 dias, data de início), `purchases`/`purchase_lines` (compras novas; `status` registrada | pendente_aprovacao | cancelada; `posted_after_close`), `recurring_expenses`, `minibar_launches` (frigobar datado, alimentado por gatilho em `room_bill_minibar_items`), `revenue_approvals`, `lodging_month_freeze`, `purchase_inbox` (caixa de conferência), `bar_product_ingredients` (ficha técnica do bar).
    - **Regras de rateio** (`src/lib/expense-allocation.ts`, puras, testadas): valor da linha ÷ prazo da categoria, distribuído por dia a partir da data da compra (centavo restante no último mês); Alimentos → ingrediente de bar segue o % dele, o resto 100% café; Demais bebidas → bar × frigobar pelas quantidades do mês (bebidas das comandas × frigobar lançado); Bebidas quentes 100% bar; Despesas de consumo 40/30/30 hospedagem/café/bar (editável); demais categorias 100% hospedagem; Impostos fora dos centros.
    - **Janela de 30 dias**: o mês fecha no último dia; lançamento tardio até 30 dias entra sozinho com a marca "lançado após o fechamento" (gatilho `purchases_set_status`); depois disso fica `pendente_aprovacao` (vermelho) até o admin aprovar/cancelar (`decidePendingPurchase`). Vale igual para receita de bar/frigobar (`revenue_approvals`, por conta e mês) e hospedagem (`lodging_month_freeze` congela os valores da Stays 30 dias após o fim do mês; correção posterior pede "Aceitar correção").
    - **Resultado mensal** (`/contabil/resultado-mensal`, SÓ admin porque `indicator_month_channels` é admin-only; `getMonthlyResult` em `monthly-result.ts`): calculado direto das fontes datadas, sem o livro. Receita de bar = comandas pela data de lançamento (`created_at` em Brasília) + taxa de serviço de 10% (zero se a conta é isenta); frigobar = `minibar_launches` por data; só conta quando a conta está fechada/paga ("a fechar" aparece à parte); hospedagem = bruta, comissão dos canais e líquida a partir de `indicator_month_channels`. Testado com um cenário montado à mão (lucro R$ 7.994,00 conferido).
    - **Telas** (menu Módulo Contábil, novas rotas em `/contabil/compras/*`, abertas também ao gerente operacional exceto o resultado): Lançar compra ou despesa (`nova`, com sugestão de ativo permanente), Relatório de despesas em regime caixa (`relatorio`, ordem cronológica, itens recorrentes do mês gerados ao abrir), Caixa de conferência (`caixa` e `caixa/[id]`: foto ao lado do formulário já preenchido pela IA) e Importar conversa do WhatsApp (`importar`). Listas contábeis: Categorias de despesa e centros, Ingredientes de produtos de bar, Itens recorrentes, Plano de itens de ativo permanente e Ficha técnica (reescrita para o modelo novo). `custo-produtos`: custo médio e margem mensal por produto de bar — ESTIMATIVA (custo de cada ingrediente, parte do bar, dividido entre os produtos pelas unidades vendidas × quantidade da ficha). Saíram do menu: Demonstrativos e Relatórios, Exportações, Pagamentos e recebimentos, Cadastro de produtos/despesas, Plano de contas, Baixa de estoque (camareira e manutenção), Lançar Compra da manutenção, alerta "itens precisam de compra" do Resumo executivo. **Mantido por dúvida**: "Pedidos de compra" da camareira (confirmar com o proprietário).
    - **Importação do WhatsApp (caminho 3)**: `whatsapp-chat-parser.ts` (formatos Android e iPhone, mensagens de várias linhas; cada foto abre um grupo com os textos seguintes do mesmo remetente; texto solto vira grupo só de texto), `purchase-ai.ts` (IA com a foto + texto, devolve categoria/ingrediente/vida útil; categoria inventada vira nula; modelo `claude-sonnet-5`), `purchase-inbox.ts`. O navegador abre o .zip com `jszip@3.10.1`, comprime cada foto e envia uma mensagem por vez; `dedupe_key` impede importar a mesma mensagem duas vezes; fotos no bucket privado `expense-receipts` em `inbox/`. `next.config.ts` ganhou `serverActions.bodySizeLimit: "4mb"` (o padrão de 1 MB barrava fotos). Caminho 1 (número oficial do WhatsApp Business) ainda não implementado: o pedido de verificação na Meta deve começar em paralelo.
    - **Ordem para a produção** (o proprietário roda no SQL Editor ANTES do código): 25 (cadastro), 26 (resultado), 27 (caixa), 28 (corte do custo no consumo), 30 (ficha técnica) e, por último e só depois de um backup e de o sistema novo funcionar, 29 (apaga compras/despesas/lançamentos contábeis/movimentos de estoque do modelo velho; sem volta).
    - **Fichas técnicas iniciais do cardápio** (`supabase/producao/32-fichas-tecnicas-bar.sql`, 11/11/2026): 35 ingredientes (com a unidade no nome, ex. "Cachaça (ml)") e 93 linhas de ficha para os 23 produtos do cardápio (só "Café expresso" fica sem ficha: é bebida quente, 100% bar, sem ingrediente), a partir de receitas tradicionais (TudoGostoso, Receiteria, Brastemp, Ajinomoto Foodservice etc.); onde as fontes não davam a quantidade por porção (macaxeira, camarão frito, caipifruta, campari, gelo, filé de camarão, pasteis), são estimativas do assistente, a ajustar pelo proprietário. Para isso o ingrediente passou a poder ser marcado também em compras da categoria "Demais bebidas" (regra `bebidas`): no custo por produto (`product-cost.ts`) a parte do Bar dessas linhas segue a proporção bar × frigobar do mês, e não o `bar_pct`.
    - **Itens recorrentes: sugestão ÚNICA na primeira importação** (11/11/2026; pedido do proprietário: NÃO deve rodar a cada importação — depois do cadastro inicial o cadastro é manual): na tela Importar há a caixa "Primeira importação (desde 01/11/2026)"; marcada, a IA devolve `recurring` em cada nota (`detectRecurring` em `purchase-ai.ts`; sem a caixa o campo nem é pedido) e, ao terminar, abre `/contabil/compras/recorrentes-sugeridos` (só admin), que agrupa por fornecedor (várias notas = 1 sugestão, vale a mais recente), deixa ajustar nome/categoria/valor/dia e cadastra os marcados em `recurring_expenses` (`registerRecurringSuggestions`, nome repetido não duplica; `last_generated_month` = mês da última nota, para não lançar em duplicidade). Testado por rota temporária (agrupamento, cadastro, sem duplicar).
    - **Definições de bebidas e café** (11/11/2026, migração `110` / `supabase/producao/34`): "Bebidas quentes" = destilados e outras alcoólicas que não são cerveja, mais vinhos — 100% bar, aceitam ingrediente (cachaça, vodka, gim em drinks); "Demais bebidas" = cervejas, águas, refrigerantes e água de coco (bar × frigobar pelas vendas). Café expresso é alimento mas o ingrediente "Café em pó (g)" tem `split_mode = bar_frigobar` (pelas vendas do mês). `expense_categories.allows_ingredient` decide em quais categorias o formulário/IA aceitam ingrediente (alimentos, demais bebidas, bebidas quentes); no custo por produto a parte do Bar usa: bebidas/café → proporção bar×frigobar; alimentos → `bar_pct`; demais (ex.: bebidas quentes) → % do Bar da categoria. Testado com cenário à mão.
    - **Caixa de conferência: Salvar, X e recorrente** (11/11/2026, sem migração): cada nota da caixa tem "Salvar" (lança como a IA leu, `quickSaveInboxItem`; se faltar categoria devolve o motivo), X (descartar) e, só para o admin, a caixa "Despesa recorrente"; o formulário de item ganhou a mesma caixa abaixo de "Ativo permanente" (`PurchaseLineInput.recurring`): `createPurchase` cadastra o item em `recurring_expenses` com `last_generated_month` = mês da nota. Reimportar o mesmo .zip é seguro: `dedupe_key` pula o que já entrou (lançado ou descartado) e só traz o que ainda faltava.
    - **Botão "Mover"** (11/11/2026, sem migração, só admin, `src/lib/actions/move-expense.ts` + `components/shared/move-line-button.tsx`): despesa simples → recorrente (cadastra o item com `last_generated_month` = mês da compra; a despesa paga continua no relatório com a marca Recorrente) ou → ativo permanente (cria o bem e marca a linha `is_asset`); ativo → despesa (escolhe a categoria; usa a linha da compra ou, se o bem não veio de compra, cria a despesa pela data/valor do bem, só a partir de 01/11/2026); recorrente → despesa (remove o item; se o mês ainda não tinha gerado, cria a despesa de hoje). Botões no Relatório de despesas, em Itens recorrentes e em Ativo Permanente.
    - **Ficha técnica e ingredientes no cardápio do bar** (11/11/2026): cada card de `/checklists/poolbar` tem o botão "Ficha técnica" (`components/shared/recipe-dialog.tsx`) e criar item novo EXIGE a ficha (>= 1 ingrediente; `createPoolbarItem` grava item + ficha e desfaz o item se a ficha falhar; `saveBarProductRecipe` também recusa ficha vazia); "Sem ficha técnica" aparece em âmbar. Ingredientes foram para `/checklists/poolbar/ingredientes` (item novo de Listas operacionais, abaixo do cardápio de bar). As rotas antigas `/contabil/listas/ingredientes` e `/ficha-tecnica` só redirecionam; saíram do menu de Listas contábeis.
    - **Editar despesa no relatório** (11/11/2026, sem migração, só admin): botão "Editar" em cada despesa registrada até 30 dias (`late_window_days`) depois do fim do mês dela (`src/lib/purchase-edit-window.ts`); `updatePurchase` (`actions/purchase-edit.ts`) edita data/fornecedor/nota/pagamento/observações e descrição/categoria/quantidade/valor das linhas (ativo permanente fora; trocar a categoria limpa o ingrediente) e recalcula o total; se `source = recorrente`, atualiza o item em `recurring_expenses` (nome, categoria, valor, dia).
    - **Categorias do cardápio do bar** (12/11/2026, migração `111` / `supabase/producao/35`): `poolbar_items.category` só aceita Petiscos, Drinks ou Outras bebidas (check no banco + select na tela; `src/lib/poolbar-categories.ts`). Drinks = caipirinhas/caipiroskas/caipifrutas, gin tônica, campari e taxa de rolha; o resto das bebidas é Outras bebidas. A tela virou "Rentabilidade de Petiscos e Drinks" (`/contabil/custo-produtos`): só Petiscos e Drinks; ingrediente usado só por Outras bebidas não aparece ali. Ficha técnica é obrigatória só para Petiscos e Drinks. Resultado mensal e divisão Bar × Frigobar não mudam (bebidas do bar = Drinks + Outras bebidas, `isBeverageCategory`). Rodar a migração ANTES do código.
    - **Prazo de consumo por ingrediente** (12/11/2026, migração `112` / `supabase/producao/36`): `ingredients.consumption_days` (padrão 30, 1–365). Compra na categoria de regra `alimentos` ligada a um ingrediente usa o prazo do ingrediente (`monthly-result.ts` e `product-cost.ts`); sem ingrediente (ou outras categorias) usa o da categoria. Editável na tela Categorias de despesa (Alimentos abre a lista de itens, `alimentos-items.tsx`, `setIngredientConsumptionDays`) e no diálogo do ingrediente. Rodar a migração ANTES do código.
    - **Tipo do ingrediente** (12/11/2026, migração `113` / `supabase/producao/37`): `ingredients.kind` = alimento | bebida_quente | demais_bebidas. Só alimentos (cafés inclusive) aparecem no card de Alimentos e têm prazo/rateio próprios; bebidas seguem o da própria categoria. `ingredientKindForCategory` (`expense-model-types.ts`) filtra o seletor de ingrediente do formulário de compra e descarta, na leitura pela IA, ingrediente de tipo incompatível com a categoria. Rodar a migração ANTES do código.
    - **Destino do custo garantido na conferência** (12/11/2026, sem migração além da 113): (1) na leitura pela IA o ingrediente manda na categoria — se o tipo dele diverge da categoria, a categoria é trocada (`purchase-ai.ts`); (2) ingrediente novo NÃO é sugerido pela IA nem cadastrado pela compra (decisão do proprietário, 12/11/2026: ingredientes vêm das fichas técnicas e só o admin os cadastra em "Ingredientes de bar da piscina"; sem correspondência, a IA só escolhe a categoria de despesa); o botão Editar do relatório permite escolher/trocar o ingrediente de uma linha (`updatePurchase` valida categoria × tipo); (3) cada linha do formulário mostra "Destino do custo" (`src/lib/purchase-routing.ts`, `describeDestination`) e o Relatório de despesas mostra o destino de cada linha; (4) "Salvar" rápido só com destino certo (`isUnsafeForQuickSave`: sem categoria, ou Alimentos sem ingrediente → abrir o item), checado também no servidor.
    - **Confirmação em lote** (12/11/2026, sem migração): na caixa de conferência, notas em que a IA escolheu categoria mas Alimentos ficou sem ingrediente (`classifyInboxLines` = "lote", `purchase-routing.ts`) aparecem num card próprio com caixas de seleção e o botão "Confirmar selecionadas" (`batch-confirm.tsx`, `confirmInboxBatch` em `purchase-inbox.ts`, até 60 por vez): lança como Café 100%, sem ingrediente. Nota sem categoria ("abrir") nunca entra em lote; "Salvar" rápido individual continua só para "ok".
    - **Aviso de possível duplicata** (12/11/2026, sem migração): `src/lib/purchase-duplicates.ts` compara por CONTEÚDO (mesmo nº de nota + fornecedor parecido ou mesmo valor; ou mesmo valor em até 3 dias com fornecedor parecido/ausente) a nota da caixa com as compras já lançadas e com as outras notas da caixa. Notas suspeitas ganham aviso âmbar na lista e no item, saem do lote e do "Salvar" rápido (checado também no servidor); o formulário (`checkPurchaseDuplicates`) pede confirmação antes de salvar. Só avisa: nunca impede. A chave `dedupe_key` da importação continua protegendo só contra reler a mesma mensagem.
    - **Renomeio e manual** (12/11/2026): "Módulo Contábil" virou "Módulo gerencial" e "Listas contábeis" virou "Listas gerenciais" no texto visível (rotas `/contabil/...` e nomes internos não mudaram). A tela "Questões e Respostas" foi varrida para o modelo simplificado: o item 13 foi dividido em três itens de manual — 13 (lançar compra/despesa: formas de lançar, verificações de duplicidade e categoria, janela de 30 dias, Relatório de despesas, categorias e centros, itens recorrentes, ativo permanente), 14 (Resultado mensal, linha a linha) e 15 (Rentabilidade de Petiscos e Drinks) — e o antigo 14 (indicadores) virou 16; itens 5, 8, 9 e 11 foram atualizados (menus, gerente operacional, e-mail de envio no menu Integração).
    - **Card "Lucro gerencial do mês"** (12/11/2026): no topo do Módulo gerencial (só admin) substituiu os cards "Saldo em caixa"/"Saldo em banco" (que vinham do livro contábil antigo, sem atualização desde o modelo simplificado); mostra o "Lucro operacional gerencial do mês" do mês corrente (`getMonthlyResult`, o mesmo número do fim do Resultado mensal) e leva ao Resultado mensal.
    - **Itens recorrentes: lançamento diário, sem duplicidade** (13/11/2026, sem migração, `src/lib/recurring.ts`): (1) `generateRecurringExpenses` roda todo dia no cron da Stays (`api/cron/stays-sync`), ao abrir o Relatório de despesas e ao cadastrar um item; cria o lançamento de cada mês no dia combinado e RECUPERA meses perdidos (até 12 meses, nunca antes de 01/11/2026 nem do mês do cadastro do item; meses com mais de 30 dias de fechados nascem pendentes); (2) cadastro de item novo (tela, caixa "Despesa recorrente", Mover, sugestões da primeira importação) procura item PARECIDO (nome parecido, ou mesma categoria e valor; ativos ou não) — tela pergunta "criar mesmo assim", os demais caminhos não criam e avisam; se há lançamento avulso parecido no mês, o item começa no mês seguinte (`last_generated_month`); (3) a nota real prevalece: `applyReceiptToRecurring` (chamada em `createPurchase`) cancela o lançamento automático do mês do item parecido (nota explica) ou marca o mês como coberto — só com linha na MESMA categoria do item, dentro do prazo de lançamento do mês e apenas lançamentos automáticos registrados de nome exato (roda com cliente admin mesmo a pedido do gerente, por isso os limites); na Caixa a nota ganha o aviso informativo "Comprovante de item recorrente" (não bloqueia Salvar/lote; duplicatas verdadeiras ainda bloqueiam).
    - **Gerente operacional restrito** (13/11/2026): lançar compra/despesa, Caixa de conferência e importar WhatsApp são SÓ do admin (menu, middleware e `requireRole` de `createPurchase`/`checkPurchaseDuplicates`/`purchase-inbox`); no Módulo gerencial o gerente vê só Resultado mensal (leitura: `getMonthlyResult` aceita `gerente_operacional` e lê com o cliente do sistema; botões Aprovar/Aceitar correção só do admin) e Relatório de despesas (sem "Lançar compra", sem Editar/Mover/Aprovar). Em Listas operacionais, "Ocorrências Manutenção" e "Manutenção Preventiva" saíram do menu do gerente e as rotas `/checklists/ocorrencias` e `/checklists/manutencao-preventiva` redirecionam. (Obs.: o gerente é quem posta as notas no WhatsApp e exporta a conversa; quem lança é o admin.)
    - **Sincronização Total só do admin** (13/11/2026): na tela Sincronização o gerente operacional vê só o botão "Parcial"; no servidor, `syncStaysAll` com `force` e as três `syncStays*` chamadas com `force: true` exigem `admin` (sem `force`, o cron e o gerente seguem normais).
    - **Resultado mensal: café dentro da Hospedagem** (14/11/2026, migração `114` / `supabase/producao/38`): o café da manhã deixou de ser card próprio — aparece como "Despesas de café da manhã" no fim do card "Hospedagem com café da manhã", com custo por diária (÷ diárias vendidas) e por hóspede (÷ hóspedes-diária, soma de `guests` da reserva por diária vendida, nova coluna `indicator_month_channels.paid_guest_nights`, preenchida pela sincronização da Stays), total das despesas dos dois e resultado combinado; cada centro ganhou o cabeçalho "Despesas" abaixo de "Receita". Meses antigos mostram "—" no custo por hóspede até a próxima sincronização.
    - **Rentabilidade em dois cards** (13/11/2026): a tela `/contabil/custo-produtos` mostra um card para **Petiscos** e outro para **Drinks** (cada um com a sua tabela e uma linha de total); a divisão usa a categoria do item no cardápio.
    - **Rentabilidade para o gerente** (13/11/2026): `/contabil/custo-produtos` entrou no Módulo gerencial do gerente operacional (logo abaixo de Resultado mensal, só consulta); `getProductCostReport` aceita admin e gerente e lê com o cliente do sistema (acesso conferido antes). Isto substitui o "só admin" da nota abaixo para a Rentabilidade.
    - **Revisão de segurança do gerente** (13/11/2026): além do lançamento de compra, passaram a ser só do admin no servidor as ações de categorias de despesa, parâmetros de ativo permanente e itens recorrentes (`expense-model.ts`), a Rentabilidade (`getProductCostReport`) e o fluxo antigo `createReceiptPurchase`. Continuam com admin + gerente os ingredientes e a ficha técnica (Listas operacionais, que o gerente gerencia).
    - **Não testado**: abrir o .zip e enviar pelo navegador, a leitura real pela IA (sem chave local), os cliques nos formulários. Rotas e testes de comportamento foram feitos por sessão real, por SQL e com servidor de IA de mentira.
    - **Lições**: (1) enviar arquivo SQL com acentos para o contêiner pelo PowerShell corrompe os acentos — copiar o arquivo (`docker cp`) e rodar com `psql -f`; (2) em Bash, heredoc com aspas/acentos quebra — usar a ferramenta de escrita; (3) `tsx` em arquivo fora do projeto não aceita `await` no topo nem import por caminho `C:/` (usar `.mts` e `file:///`).

79. **Parte 73 — Resumo executivo em dois painéis e menus reorganizados** (17/11/2026, sem migração): o `/dashboard` virou dois painéis em abas, **Operacional** e **Gerencial** (`dashboard-view.tsx`, dados em `src/lib/dashboard-data.ts`; o gerente operacional vê só o operacional). Painel operacional: serviços de hoje, pendentes de revisão, ocorrências, chegadas/saídas, café, contas abertas, suítes vagas limpas/sujas (regra extraída para `src/lib/available-suites.ts`, usada também pela tela de suítes) e os 5 mais consumidos por quantidade desde o início (frigobar, petiscos, drinks, outras bebidas). Painel gerencial: lucro, receita, despesas, ADR, ocupação, avaliações, gráfico de receita × ocupação, resultado por centro e maiores despesas. Os submenus do Resumo saíram: Calendário de reservas - Stays (1º), Serviços nas suítes e Suítes vagas e limpas (após Planejamento diário) foram para o Módulo operacional; Indicadores, Ticket médio e Avaliações dos hóspedes (nessa ordem, após Relatório de despesas) para o Módulo gerencial; as telas Consumo de frigobar e Consumo de bar foram removidas. As rotas continuam `/dashboard/...`; os "Voltar" apontam para o módulo novo; na barra lateral "Resumo executivo" só fica ativo em `/dashboard` (`exact`). O botão "Voltar" ganhou destaque (borda, fundo e negrito). Gerente: Calendário, Serviços nas suítes e Suítes vagas no operacional e Avaliações no gerencial.

80. **Parte 74 — Aba Gerencial do Resumo executivo ampliada** (18/11/2026, sem migração): o gerente operacional também vê a aba Gerencial (os links de Indicadores ficam sem clique para ele). Gráfico de 12 meses atrás + mês corrente (barra dourada) + 5 à frente: barra larga = receita de hospedagem, barra estreita sobreposta = lucro gerencial (`getMonthlyResult` por mês, só de nov/2026 em diante; segundo eixo X escondido para as barras se sobreporem) e linhas de ocupação, ADR e RevPAR (STR). Receita e despesa por centro: hospedagem + café juntos, em dois cards (mês corrente; acumulado dos últimos 12 meses, nunca antes de nov/2026). Maiores despesas: mês corrente e média mensal do mesmo período (ordenadas pelo maior dos dois). Avaliações em escala 0–10 (×2) com média geral do Booking e por item. Os indicadores do painel vêm de `loadIndicators` (`src/lib/indicators-load.ts`, sem checagem de papel; a página confere o acesso) lido com o cliente do sistema.

81. **Parte 75 — Aba Operacional reorganizada** (18/11/2026, sem migração): saíram os cards Serviços concluídos hoje, Pendentes de revisão, Ocorrências hoje (a Manutenção já mostra) e Serviços de hoje; entraram "Suítes de hoje" (mesma lista de Serviços nas suítes), "Chegadas e saídas de hoje" (suíte, primeiro nome, horário previsto; saídas com suíte e primeiro nome), "Mesas do café" com hoje e amanhã (mesas e hóspedes) e os minicards "Contas com checkout em aberto" e "Contas com checkout fechadas, não pagas" (contas não avulsas de quem já saiu, `group === former`). Mais consumidos agora é do MÊS CORRENTE (top 5) com barra do mês anterior, e abaixo de cada um uma pizza dos 5 maiores desde o início (soma 100% entre eles). Frigobar por mês vem de `minibar_launches.delta` por `launched_on` (só desde nov/2026); bar por mês, de `bar_comandas.created_at` em Brasília. Dados em `getOperationalDashboard`/`getTopConsumption` (`src/lib/dashboard-data.ts`). **Atualizado em 01/12/2026**: os gráficos mostram o mês corrente e, abaixo, cada mês anterior do mais recente ao mais antigo (até 12 meses, nunca antes de out/2026, `CONSUMPTION_CHART_START`); os 5 itens são os mais consumidos no período inteiro (antes eram só os do mês corrente, por isso ficavam vazios no dia 1º). No celular os cartões não têm mais altura igual (`sm:auto-rows-fr`).

82. **Parte 76 — Cartões do Resumo executivo como botões em relevo** (18/11/2026, sem migração): todos os cartões das duas abas são clicáveis (cartão inteiro = link, por isso não há links dentro deles) e levam à tela que amplia a informação (Suítes de hoje → Serviços nas suítes; Chegadas/saídas → Chegadas & saídas; Mesas → Mesas do café; Suítes vagas → Suítes vagas e limpas; Manutenção → Ocorrências; contas e consumo → /frigobar; Indicadores só para o administrador; centros → Resultado mensal; despesas → Relatório de despesas; avaliações → Avaliações dos hóspedes). Visual em `dashboard-view.tsx`: `Shell`/`Panel`/`Kpi` com cor de destaque (`ACCENTS`: faixa no topo + fundo tingido), sombra com degrau (`RAISED`) que sobe no hover e afunda ao clicar.

83. **Parte 77 — Contas pagas com tabelas completas e reabertura pelo admin** (18/11/2026; migração `125` / `supabase/producao/51`): (a) no card "Contas pagas nos últimos 30 dias" (`PaidBillsCard`), contas pagas a partir de 18/11/2026 (`NEW_BILLING_PAID_FROM`, `src/lib/room-bills.ts`) mostram as tabelas de frigobar por dia e bar por comanda iguais às da conta fechada (`RecentlyPaidBill.minibarMatrix/barMatrix`); as anteriores ficam com a lista simples, intocadas. (b) Botão "Reabrir conta (paga por engano)" só para o admin e só em contas pagas desde 18/11/2026: RPC `resurrect_room_bill` volta a conta para `aberta` com todo o consumo, apaga closed/reopened/paid_* e `payment_method` e acrescenta uma entrada em `room_bills.reactivation_log` (jsonb: quem pagou e quando, quem reabriu e quando); o rodapé do card (`ReactivationNotes`) mostra esse histórico, inclusive depois de a conta ser fechada e paga de novo. Falha com mensagem se já existir outra conta não paga do mesmo hóspede/suíte. Rodar a migração ANTES do código (a leitura passa a pedir `reactivation_log`).

84. **Parte 78 — Tradutor de voz para hóspedes estrangeiros** (19/11/2026; migração `126` / `supabase/producao/52`): tela `/tradutor` (camareira e gerente; `src/app/(camareira)/tradutor/`) com 2 botões enormes, EU FALO e HÓSPEDE FALA, sem texto na tela, sem bandeiras e com toque para começar e toque para terminar (pausa não corta; encerra sozinho após 8 s de silêncio). Fluxo: o navegador grava o áudio (`MediaRecorder`) e envia a `POST /api/translator` (`src/app/api/translator/route.ts`, confere papel camareira/gerente/admin): voz→texto no Google Speech-to-Text v2 modelo `chirp_2` (`src/lib/google/speech.ts`; hóspede em `languageCodes: ["auto"]`, o idioma detectado precisa ser inglês/espanhol/francês/italiano/alemão; camareira em pt-BR com lista de palavras da pousada) → tradução pelo Claude (`src/lib/translator.ts`, modelo `TRANSLATOR_MODEL` ou `claude-haiku-5-5` com reserva `claude-sonnet-5`; prompt trata português regional/errado) → voz neural do Google Text-to-Speech (MP3, mais lenta para o hóspede). "Começar" fala em inglês "Please speak in English or in your own language". Idioma do hóspede vale até NOVA CONVERSA e é redetectado a cada fala dele. Autenticação Google sem biblioteca extra (`src/lib/google/auth.ts`): chave da conta de serviço em `GOOGLE_SERVICE_ACCOUNT_JSON` (Vercel) ou no arquivo local `google-service-account.json` (no `.gitignore`). Controle de gasto: áudio até 2 MB, 40 s por fala e 150 falas/dia por pessoa (`translator_calls`). Testado no banco local com vozes sintéticas do Google nos 5 idiomas (idioma e texto detectados certos; ~3 s por fala) e a tradução com um servidor de IA de mentira (a chave local da Anthropic é inválida); NÃO testado: microfone real no celular e o Claude real. Produção: rodar o SQL 52 ANTES do código, criar `GOOGLE_SERVICE_ACCOUNT_JSON` na Vercel e redeploy. Velocidade (19/11/2026): medido em produção ~4 s no servidor + ~1,8 s de rede; o banco levava 1,4 s porque as funções da Vercel rodavam nos EUA e o Supabase está em São Paulo (sa-east-1) — `vercel.json` ganhou `"regions": ["gru1"]` (todas as funções do app rodam em São Paulo); a rota usa `getClaims()` (sem ida à rede quando possível) e anota o uso depois da resposta (`after()`); gerente/admin veem "Tempos" por etapa em "Ver o que foi entendido". Voz para texto (Chirp 2) tem piso ~1,5–2 s em qualquer modelo; tradução com Claude Haiku 5.5 leva ~0,7 s.

85. **Parte 79 — Tamanho da mesa do café** (20/11/2026; migração `127` / `supabase/producao/53`): `breakfast_tables.size` (pequeno | medio | grande; as mesas existentes ficam pequeno, a retangular grande). `src/lib/table-size.ts`: cada tamanho é 50% maior que o anterior (fatores 1 / 1,5 / 2,25); redonda e quadrada 70 / 105 / 157,5; retangular mantém o lado menor sempre em 70 e só o lado maior (altura) muda: 88,9 / 133,3 / 200 (o grande é o da Mesa 7). Em Listas operacionais > Layout & mesas, a mesa nova ganha o seletor de tamanho ao lado da quantidade de hóspedes e cada card tem o lápis (`EditTableButton`, action `updateTableSeatsAndSize`) que muda hóspedes e tamanho e recalcula width/height. Rodar a migração ANTES do código.

86. **Parte 80 — Avisos push de nova ocorrência de manutenção** (SUPERADO e REMOVIDO na Parte 81: o push do navegador não funcionou no Samsung do funcionário; hoje os avisos são pelo Telegram, item 87. Ficaram só o agendador pg_cron + `/api/cron/push-reminders`, `daily_room_task_occurrences.push_notified_at` e um `public/sw.js` que apenas se desinstala nos aparelhos antigos; `supabase/producao/59` apaga as tabelas `push_*`.) (20/11/2026; migração `128` / `supabase/producao/54` + agendamento `55`): notificação no celular/navegador do funcionário de manutenção e do admin a cada ocorrência registrada. Biblioteca `web-push` (VAPID: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` na Vercel e no `.env.local`); `public/sw.js` (service worker: mostra a notificação com `requireInteraction`, `renotify`, `vibrate: []`, e avisa `/api/push/ack` quando é aberta ou dispensada); `src/lib/push.ts` (`notifyNewOccurrences`, `sendReminders`); `src/lib/actions/push.ts` (inscrever, remover e testar aparelho); botão `PushSettings` nas telas de ocorrências da manutenção e do admin. Tabelas `push_subscriptions` (aparelhos) e `push_alerts` (por ocorrência e aparelho: último envio, contagem e `acknowledged_at`); `daily_room_task_occurrences.push_notified_at` marca o primeiro aviso (as existentes ficam marcadas). Gatilho: `finalizeService` e `addOccurrence` chamam `notifyNewOccurrences()` em `after()`. Lembrete a cada 5 min (até 36 vezes) enquanto a ocorrência estiver `pendente` e a notificação não tiver sido dispensada: o banco (pg_cron + pg_net, SQL 55) chama `GET /api/cron/push-reminders` com `CRON_SECRET` (a Vercel Hobby só aceita cron diário; o GitHub Actions a cada 5 min estouraria os minutos grátis de repositório privado). Rotas `/sw.js` e `/api/push/ack` são públicas no proxy. Testado no banco local com um servidor de push de mentira (aviso novo, endereço morto apagado, lembrete após 6 min, ack para os lembretes, cron sem segredo 401); NÃO testado em celular real. Android: o som é o do canal de notificações do Chrome e segue o modo silencioso; se vibrar, é configuração do Android para esse canal.

78. **Parte 72 — Contas por reserva, frigobar diferencial e fluxo Começar** (14/11/2026; migração `115` / `supabase/producao/39` e `40`): (a) a conta de bar/frigobar é por **reserva** (`room_bills.stays_reservation_id` + `stay_check_in/out`; índice único (suíte, reserva) entre não pagas) — acabou o limite de 2 por suíte; `guest_slot` virou informativo (API). `syncRoomBillsForSuite` (`stays-sync.ts`) cria a conta de cada hóspede na pousada, preenche nome/datas e apaga só contas zeradas de quem saiu; `pay_room_bill` não cria conta nova; as funções de conta aceitam `p_bill_id`. (b) `room_night_occupancy` guarda quem dormiu na suíte na noite anterior (sync); `findLastNightOccupant` (`room-occupancy.ts`) lê dela e, se faltar, consulta a Stays. (c) Checklist da camareira não grava nada até `finalize_daily_room_task` (itens, troca de roupa, ocorrências, frigobar **diferencial somado** à conta da noite anterior, observação; frigobar do dia em `daily_room_task_minibar_items`); botão "Serviço na suíte finalizado"; Somente Chegada sem frigobar. (d) `start_daily_room_task` ("Começar", início = 1º clique), "Cancelar escolha", "Hóspede não quis o serviço" (só arrumação/troca; vira "Sem trabalho" no planejamento); o checklist redireciona para /tarefas se não começado; "Cancelar" de serviço anterior removido. (e) "Consumo por suítes" em 3 cards (na pousada / já saíram / pagas 7 dias); seletor de comanda só com contas na pousada. Rodar a migração ANTES do código e depois a Sincronização Parcial (preenche datas das contas). (m) Comanda: sem lápis nas listas (camareira e admin/gerente) — o botão "Editar comanda" fica na janela/página da comanda (evita sobrescrever comanda antiga com pedido novo); "+ Novo pedido" em destaque; telas "Consumo por suítes" do admin/gerente renomeada para "Consumo total por suíte". Gerente operacional também corrige consumo (migração `124` / `producao/50`: `edit_comanda`, `cancel_comanda`, `set_minibar_consumption*`, `edit_minibar_column` aceitam `is_admin_or_gerente()`; middleware libera `/comanda` menos `/comanda/novo`, que o gerente não usa). Regra mantida: só quem lançou a comanda, admin ou gerente edita/cancela. (l) Edição direta de coluna do frigobar (lápis; migração `122` / `producao/48`): **cada coluna tem o valor GRAVADO** em `room_bill_minibar_columns` (chaves `prior` = "Até 14/11", `s:<serviço>`, `a:<dia>`) e o total do item (`room_bill_minibar_items.quantity`) é a soma das colunas — sem cálculo "pela diferença"; o gatilho `maintain_minibar_columns` mantém as colunas nos caminhos normais (checklist, correção, adicional) e `edit_minibar_column` grava a coluna e refaz o total (histórico em `minibar_edit_history`). A migração converte só contas NÃO pagas (a partir do registro `minibar_launches`); contas pagas ficam intocadas e `buildMinibarMatrices` as monta pelo método antigo. A migração `123` / `producao/49` corrige a conversão: consumo de conta não paga lançado depois de 14/11 sai de "Até 14/11" e vai para a coluna do serviço (`daily_room_task_minibar_items`), do dia do lançamento (`minibar_launches.launched_on`) ou do check-in; "Até 14/11" só fica para estadias que já existiam em 14/11 e nunca é criada em lançamentos novos. Regras: conta aberta/reaberta/fechada, nunca paga; lançamento adicional só com conta fechada (`set_minibar_consumption_closed`, sem reabrir); checklist continua bloqueado em conta fechada; tela do serviço rotulada "Lançamento original"; PDFs `no-store`. (k) Frigobar por dia: `minibar_launches.source/task_id` (migração `121` / `producao/47`) + `bill-consumption.ts` (matrizes frigobar por dia e bar por comanda na conta e no PDF); página `/comanda/[id]`; "Serviços dos últimos 30 dias"; recusa do hóspede com reposição de frigobar (`decline_service_with_restock`, `daily_room_tasks.declined_restock`, conta como serviço feito, nunca como troca); `BackLink` volta pelo histórico. (j) `bar_comanda_history` (migração `120` / `producao/46`): lançamento/edição/cancelamento com antes e depois, mostrado no detalhe da comanda. (i) Comanda só é editada/cancelada por quem a lançou ou pelo admin (confirmação na tela; migração `119` / `producao/44`); admin fecha/reabre/paga e cria avulsa; inativas/pagas = 30 dias; Histórico tem cards de contas pagas e comandas inativas do período. (h) Conta paga nunca é recriada: `ensure_room_bill_for_reservation` recusa (migração `118` / `producao/43`), o sync não recria e o checklist bloqueia frigobar (consumo achado depois = perda). (g) **Conta avulsa** (migração `117` / `supabase/producao/42`): `room_bills.room_id` e `bar_comandas.room_id` nulos, `is_walkin`, `walkin_phone`; `create_walkin_bill` (nome, telefone, data); sem frigobar; fora da API de consumos; o sync não cria conta nova para quem faz check-out hoje; botões renomeados (QR code - PIX, Reabrir conta, A conta foi paga). (f) Revisão/correção mostram o frigobar DO DIA da executora; `apply_correction_minibar` (migração `116` / `supabase/producao/41`) ajusta a conta pela diferença do dia.

87. **Parte 81 — Avisos de ocorrência pelo Telegram (substitui o push do navegador)** (20/11/2026; migração `129` / `supabase/producao/56`): o push do navegador não aparecia no Samsung do funcionário (falha do aparelho/Chrome), então os avisos passaram a sair pelo bot `@VilaCoradaAvisosBot`. Tabelas `telegram_links` (usuário ↔ chat), `telegram_link_tokens` (código de uso único, 15 min) e `telegram_alerts` (por ocorrência e conversa: envios, `last_message_id`, `acknowledged_at`). Fluxo: tela de ocorrências/Integração > "Avisos no celular" (`TelegramSettings`) gera o link `t.me/VilaCoradaAvisosBot?start=<código>`; o webhook `POST /api/telegram/webhook` (público no proxy, protegido por `TELEGRAM_WEBHOOK_SECRET` no cabeçalho `X-Telegram-Bot-Api-Secret-Token`) liga a conversa e trata o botão "Estou ciente" (encerra os lembretes). `src/lib/telegram.ts` envia; `src/lib/occurrence-alerts.ts` (`notifyNewOccurrences`/`sendReminders`) avisa pelo Telegram, reaproveitando o gatilho em `after()` e o agendador de 5 em 5 min (`/api/cron/push-reminders`); cada lembrete apaga o anterior. Destinatários: manutenção + admin ativos. Env na Vercel: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` (opcionais `TELEGRAM_BOT_USERNAME`, `APP_BASE_URL`, `TELEGRAM_API_BASE` só para testes). O webhook é registrado uma vez com `setWebhook` (secret_token). A lógica de envio/lembrete vive em `src/lib/occurrence-alerts.ts` (o antigo `src/lib/push.ts` e o `web-push` foram removidos). Testado no banco local com um Telegram de mentira (ligação, aviso, lembrete, ciente); NÃO testado com o Telegram real.

88. **Parte 82 — Avaliação da Inteligência Artificial numa ocorrência de manutenção** (20/11/2026; migração `130` / `supabase/producao/57`): cada card da tela de ocorrências do funcionário de manutenção tem o botão "Avaliação da Inteligência Artificial", que abre `/manutencao/ocorrencias/[id]/avaliacao-ia` (com "Voltar"). A IA (`claude-sonnet-5`, ou `OCCURRENCE_AI_MODEL`) lê a categoria, a descrição e até 4 fotos e devolve: possível problema (1 parágrafo, no máximo 30 palavras, cortado no servidor se passar), procedimento em passos, materiais, ferramentas, cuidado de segurança e um termo de busca. O link do YouTube é uma BUSCA pelo termo (a IA não consegue garantir um vídeo que exista). O resultado fica guardado em `daily_room_task_occurrences.ai_assessment` (com um código do conteúdo: se descrição, categoria ou fotos mudarem, gera de novo); "Gerar avaliação novamente" é uma Server Action (POST), e QUALQUER chamada à IA (primeira, regeração ou que falhe) reserva antes uma vaga atômica por ocorrência (`ai_requested_at`, migração `131` / `producao/58`, intervalo de 2 min), o que vale também para pedidos simultâneos (`regenerateOccurrenceAssessment`). Um gatilho no banco (`protect_occurrence_ai_columns`) ignora qualquer escrita das colunas `ai_*` por usuário logado: só o servidor (chave de serviço) as grava. As fotos da camareira já apareciam no card da manutenção desde a Parte 48. Lógica em `src/lib/occurrence-ai.ts`. Testado no banco local com uma IA de mentira (1 chamada, cache, regeração, foto enviada); NÃO testado com a IA real.

89. **Parte 83 — Esclarecimento: como o início do serviço é registrado** (27/11/2026, sem mudança de código nem migração): verificado por leitura do código e teste no banco local que o início (`daily_room_tasks.claimed_at`/`started_at`) é o primeiro clique em "Começar" (`start_daily_room_task` só grava se `started_at` ainda é nulo, e sobrescreve o `claimed_at` provisório da escolha); "Continuar" e abrir o checklist não gravam nada; "Cancelar escolha" zera tudo; não há pausa (a duração vai até "Serviço na suíte finalizado"). Na limpeza adicional, o início também é o Começar da 1ª camareira (a escolha da 2ª só libera o botão). "Questões e Respostas" ganhou o parágrafo "Como o horário do serviço é registrado" e a frase errada sobre a limpeza adicional foi corrigida.

90. **Parte 84 — Limpeza adicional a cada duas semanas e sem saída com chegada** (29/11/2026, sem migração; vale a partir da distribuição de 30/11/2026, `EXTRA_RULES_V3_START`): `planExtraCleaningV3` (`extra-cleaning.ts`, pura, 13 casos testados) exige no mínimo 14 dias entre duas limpezas adicionais da mesma suíte (para trás e para frente) e só aloca a troca e à somente saída (`EXTRA_BASE_TYPES_V3`); mantém teto por dia V2, ordem dos dias, feriados e preferência somente saída > troca; a prioridade de suítes olha as 2 semanas anteriores. `allocateExtraCleaning` (`stays-sync.ts`) busca as já marcadas de 14 dias antes a 14 depois e, nos dias V3, remove a marca (e os 4 itens extras) das pendentes, sem camareira e não travadas que já não cumprem a regra (`extraCleaningToRemoveV3`), reaproveitando a vaga; idempotente. A marca manual do admin/gerente (qualquer dos 3 tipos) não mudou. Testado no banco local com um cenário de 8 suítes (via rota temporária, removida): saída com chegada e suíte com conflito perderam a marca, a somente saída foi escolhida, 2ª rodada sem mudanças. PRD em `PRD_limpeza_adicional.md` seção 3; "Questões e Respostas" atualizada.

91. **Parte 85 — Escala de Trabalho das camareiras (jornada 5x2)** (29/11/2026; migração `132` / `supabase/producao/60`; requisitos, análise legal e decisões em `PRD_EscaladeTrabalho.md`): escala sempre das próximas 4 semanas (a partir da que contém amanhã). Até 15/12/2026, semanas da regra antiga cadastradas na migração; de 16/12/2026 em diante, calculadas: 5x2 com a folga quinzenal do domingo como uma das 2 folgas (grupos A/B, A folgou em 15/11/2026), folgas da Opção B (5 camareiras seg/sex/sáb, 4 ter/qua/qui, 3 dom; Carnaval: 5 seg/ter/qua de Cinzas), rodízio semanal por `assignWeekHomes` (regras rígidas + 4 semanas à frente) e substituições diárias por `allocateDay` (`src/lib/work-schedule/rules.ts`, puras e testadas). `regenerateWorkSchedule` (`generate.ts`) grava `work_weeks`/`work_week_assignments`/`work_days`, nunca muda o passado nem o serviço de semana já começada, respeita `locked` (a Sincronização Total usa `force`); roda no cron, em `syncStaysAll`, após cada edição (`src/lib/actions/work-schedule.ts`, admin e gerente) e ao abrir a tela se faltar semana. Jornada 8h24 + 1h de almoço até 15/12/2027 e 8h + 1h depois (`workMinutes`). Telas: `/operacional/escala` (cards de camareiras e serviços, avisos de >6 dias seguidos, escala editável com cadeado, atualização a cada 20 s), `/escala` (camareira, só leitura) e card no Histórico. Testado no banco local (regras: 23 casos; gerador; travas parcial/total; ações com sessão real de admin e de camareira; telas). Não testado: cliques no navegador. **Ajuste (migração `133` / `producao/61`)**: a regra antiga (até 15/12/2026) também vira escala dia a dia, com folga fixa semanal (`work_staff.legacy_off`: Josivete seg, Viviane ter, Regiane qua, Neiva qui, Karolina sex, Geovana sáb desde 30/11) **mais** o domingo do grupo, as mesmas substituições e os horários antigos; dias passados só são preenchidos se não existirem. Em `allocateDay`, quem é do último serviço (Ajuda geral) cobre primeiro as folgas dos mais importantes. Dia editado à mão: o horário segue sempre a regra da semana (antiga: horário antigo do serviço naquela semana; 5x2: chegada + jornada + almoço), inclusive no recálculo; células editadas ficam em amarelo (`bg-amber-200`, como as mesas editadas) só para admin e gerente.

92. **Parte 86 — Índice de carga de trabalho das camareiras no Resumo executivo** (01/12/2026; migração `134` / `supabase/producao/62`): índice 4 da análise de 01/12/2026 (`src/lib/workload-index.ts`, `WORKLOAD_WEIGHTS`: saída com chegada 1,2; somente saída 1; troca 0,75; arrumação 0,5; somente chegada 0,3; hóspede no café 0,1). `syncWorkloadIndex` (`src/lib/workload-sync.ts`, fora de arquivo "use server" de propósito para não virar ação chamável por qualquer usuário; chamada só por `syncStaysAll` e pelo cron) grava em `workload_index_daily` as contagens de cada dia (serviço de cada suíte por `deriveWorkType`, sem histórico de trocas; hóspedes no café = check-in antes do dia e check-out no dia ou depois), de 12 meses antes do mês corrente até o fim dele (reservas confirmadas e contratos, sem pré-reservas); a 1ª vez refaz tudo, depois só do mês anterior em diante. O índice é calculado na tela (`getWorkload` em `dashboard-data.ts`). Cards na aba Operacional: "diário" (por dia da semana: mês corrente, mesmo mês do ano anterior e média dos 12 meses anteriores) e "mensal" (soma de cada mês, do corrente aos 12 anteriores), com aviso de mudança no número de suítes (`suitesInMonth`). Ordem no celular via `order-N` com as colunas em `display: contents` (no computador, 3 colunas): Suítes de hoje, Chegadas e saídas, Mesas, Suítes vagas, Índice diário, Índice mensal, Manutenção, Contas de consumo, mais consumidos. Dezembro/2025 tem pouco movimento na própria Stays (70 hóspedes no café no mês). Testado no banco local com a Stays real (396 dias, 13 s) e a ordem conferida no Edge em 390 px e 1400 px.

93. **Parte 87 — Cancelar uma conta de consumo** (19/12/2026; migrações `135` (enum, rodar SOZINHA) e `136` / `supabase/producao/63-cancelar-conta-1-status.sql` e `64-cancelar-conta-2.sql`): botão "Cancelar a conta" (`src/components/shared/cancel-bill-button.tsx`) em "Consumo total por suíte" (`/frigobar`), só para o admin (`canCancelBills`) e só nas contas do card "Hóspedes que já saíram" (`room.group === "former"`: check-out antes de hoje; avulsa depois do dia dela) — decisão do proprietário: é uma limpeza dessas contas; conta de hóspede ainda hospedado não tem o botão (o servidor também recusa). Pede a senha do admin (`verifyAdminPasswordForCancel`/`cancelRoomBill` em `room-bills.ts`: confere a senha num cliente `@supabase/supabase-js` à parte e encerra essa sessão com `signOut({ scope: "local" })`) e o motivo: `nao_consumiu` ("Erro, hóspede não consumiu": estorno de estoque das receitas, como `cancel_comanda`) ou `cortesia` (sem estorno). A RPC `cancel_room_bill` guarda em `room_bills.cancellation_snapshot` o frigobar, as comandas e os totais, cancela as comandas (com histórico), zera o frigobar (lançamentos `source = 'cancelamento'`) e muda o status para o valor NOVO do enum, **`cancelada`** (sem `paid_at`/`payment_method`), com `cancelled_at`/`cancelled_by`/`cancellation_reason`. Gatilhos `guard_cancelled_room_bill` (room_bills) e `guard_cancelled_bill_children` (bar_comandas, room_bill_minibar_items) recusam qualquer mudança/lançamento/exclusão numa conta cancelada (para apagar fixture de teste, desligar os gatilhos na mesma transação). Índices de "conta em uso" e `ensure_room_bill_for_reservation` passaram a ignorar `cancelada`; no código, listas de contas não pagas usam `.not("status", "in", "(paga,cancelada)")`, a sincronização não apaga nem recria conta cancelada e `hasPaidBillOnly` trata cancelada como encerrada. API de consumos: status `cancelled` + `cancelled_at` (openapi.yaml). Card "Contas canceladas" em `/frigobar` (30 dias) e no Histórico. Resultado mensal: cancelada nunca é receita; na cortesia as quantidades continuam na divisão bar × frigobar e nos "mais consumidos". **Gestão** (`src/gestao`, outro desenvolvedor): `consumos-direct-reader` ainda mapeia status desconhecido para "open" e `unpaid-consumption-bills` usa `neq paga` (a conta cancelada tem total 0, então é ignorada) — avisar para tratarem `cancelada`. Testado no banco local (SQL: recusa com hóspede na pousada, cancela quem saiu e avulsa, travas em todos os caminhos, camareira barrada) e no Edge com sessão real (botão só na conta de quem saiu, senha errada, cortesia, card).

94. **Parte 88 — Escala por posições, publicação para as camareiras e travas da lei** (19/12/2026; migração `137` / `supabase/producao/65-escala-posicoes.sql`): cada camareira ocupa uma posição "camareira da segunda" ... "camareira do sábado" (`work_staff.slot_day` 0–5, `slot_rank` 1; a partir da 7ª, com as 6 primeiras ocupadas, `slot_rank` 2 = "segunda camareira do dia", mesmas folgas e mesmo grupo da 1ª) ligada ao usuário (`work_staff.profile_id`). Folgas e grupo vêm da posição (`SLOT_OTHER_OFF`/`SLOT_SUNDAY_GROUP` em `rules.ts`): seg B (seg+qua), ter A (ter+qua), qua A (qua+qui), qui B (qui+ter), sex B (sex+qui), sáb A (sáb+ter) — 1 folga seg/sex/sáb, 2 ter/qua/qui, 3 dom, nunca 3 folgas seguidas; grupos mantidos (trocar Karolina/Geovana deixaria uma delas 3 domingos sem folga na passagem). Exceção do Carnaval mantida. A posição é escolhida em Usuários (`users.ts` + `src/lib/work-schedule/positions.ts`: `availableSlots`, `openSlot`, `moveSlot`, `closeSlot`): nova camareira entra hoje; troca de posição vale da próxima segunda; desativar/excluir = trabalha hoje e sai amanhã; se a 1ª do dia sai, a 2ª vira 1ª. "admin-camareira" nunca entra. O card "Camareiras e folgas fixas" virou só informativo (ações `saveScheduleStaff`/`removeScheduleStaff` removidas). **Publicação** (`src/lib/work-schedule/publication.ts`, tabela `work_schedule_publication`, linha única com as semanas em JSON): a tela da camareira (`/escala`, `loadPublishedSchedule`) mostra só a escala publicada; admin/gerente veem o rascunho com aviso "Escala pendente de atualização" e o botão "Atualizar escala para as camareiras" (`publishScheduleForStaff`). Mudanças de cadastro, tipos de serviço e edições à mão esperam o botão; a semana nova é publicada sozinha (`autoPublishNewWeeks`, no fim de `regenerateWorkSchedule`) só se não houver outra pendência; na 1ª execução `ensurePublication` publica a escala gravada antes de recalcular. **Edição à mão** (`setScheduleDay`): recusa (`legalEditProblem`) menos de 2 folgas numa semana 5x2 completa, mais de 6 dias seguidos de trabalho e dois domingos seguidos trabalhando; 3 folgas na semana são aceitas (para trocar uma folga de dia: dá a nova antes de tirar a antiga). Lição: na renderização que recalcula a escala, a 2ª leitura com o client do usuário pode vir do cache de requisições do Next (mesma URL) e mostrar dados antigos — a tela se corrige no recarregamento automático de 20 s. Testado no banco local com sessão real (pendência, camareira vendo a antiga, 7ª camareira com só as "segundas" disponíveis, promoção ao desativar, exclusão, publicação) e as travas com casos sintéticos.

95. **Parte 89 — Ler de novo, com a IA, notas da Caixa de conferência que deram erro** (20/12/2026, sem migração): em produção a importação do WhatsApp falhou com "401 invalid x-api-key" porque as chaves da Anthropic (`ANTHROPIC_API_KEY`) tinham sido criadas com validade de 30 dias e expiraram; a solução é uma chave nova SEM expiração (de preferência numa conta de serviço) na Vercel + Redeploy. Como a importação guarda a nota com `ai_status = 'erro'` e reimportar o .zip pula a mensagem (`dedupe_key`), foi criada `rereadInboxItem` (`purchase-inbox.ts`, só admin): baixa a foto guardada no bucket `expense-receipts` e chama `readPurchaseWithAI` de novo. Botões (`caixa/reread-button.tsx`): "Ler novamente com a IA" no cartão e na tela da nota (recarrega a página para o formulário vir preenchido) e "Ler novamente todas as notas com erro (N)" no topo da Caixa — lê uma por vez no navegador e para logo se a 1ª falhar por chave/crédito. A mesma chave serve ao tradutor, à avaliação de ocorrências, aos assuntos das avaliações e à compra na feira. Teste local: o SDK da Anthropic respeita `ANTHROPIC_BASE_URL`, então `ANTHROPIC_BASE_URL=http://127.0.0.1:4599 npm run dev` com um servidor de mentira testa a leitura sem chave real (feito: 3 notas com erro passaram a "lida", com e sem foto).

96. **Parte 90 — Escala dos funcionários de manutenção** (22/12/2026; migração `138` / `supabase/producao/66-escala-manutencao.sql`):
    tela `/operacional/escala-manutencao` (admin e gerente, "Escala de funcionários de manutenção", logo abaixo da escala das camareiras,
    que passou a se chamar "Escala de camareiras" no admin/gerente) e `/manutencao/escala` ("Escala de trabalho", só leitura, menu do
    funcionário de manutenção). Sistema SEPARADO do das camareiras: tabelas `maint_positions` (posição N: `off_a`/`off_b` = 2 folgas fixas
    seg–sáb, `off_kept` = a que fica na semana do domingo, `sunday_ordinal` 1–4 único = domingo do mês, `profile_id` único = quem ocupa),
    `maint_days` (posição × data: trabalho | folga | folga_domingo, horários, `locked`) e `maint_schedule_publication` (o que os
    funcionários veem). Regras puras em `src/lib/maint-schedule/rules.ts`: 5x2; 1 domingo de folga por mês a partir de jan/2027
    (func. 1 = 3º domingo, terça+quarta, mantém quarta; func. 2 = 2º domingo, quinta+sexta, mantém quinta); domingo de feriado
    nacional ou de Carnaval (`isCarnivalSunday`, novo em `holidays-br.ts`) nunca é folga — 1º/2º domingo vai para o anterior, 3º/4º
    para o seguinte, sem cair no de um colega (verificado até 2040: no máximo 5 domingos seguidos de trabalho e 6 dias seguidos).
    Jornada: chegada 07:00 + `workMinutes` (8h24 até 15/12/2027) + 1h. `regenerateMaintSchedule` (`generate.ts`) grava as 4 semanas
    a partir da que contém amanhã, nunca muda o passado, preserva `locked` salvo com `force`; roda no cron, em `syncStaysAll` (Total =
    `force`), nos botões "Atualizar escala (preserva/desfaz edições)" e ao abrir a tela se faltar semana. Edição à mão (`setMaintDay`)
    recusa < 2 folgas na semana, > 6 dias seguidos e > 6 domingos seguidos (`maintEditProblem`). Publicação igual à das camareiras
    (botão "Atualizar escala para os funcionários de manutenção"; semana nova publica sozinha sem outra pendência). A posição do
    funcionário é escolhida em Usuários (só posições livres + "Sem posição"); desativar/excluir libera a posição. Sem card no Histórico.

97. **Parte 91 — Data da nota lida pela IA (dia e mês invertidos)** (22/12/2026, sem migração): a IA lia notas brasileiras
    como mês/dia (02/12/2026 → 12/02/2026) e a compra era recusada (antes de 01/11/2026) ou, pior, entrava com data errada.
    (1) Os prompts (`purchase-ai.ts` e `receipt-ai.ts`) dizem que as datas são DIA/MÊS/ANO, com exemplo. (2)
    `reconcileReceiptDate` (`src/lib/receipt-date.ts`, pura, 9 casos testados) confere a data da IA com a data da mensagem do
    WhatsApp: aceita de 60 dias antes até 1 dia depois; senão tenta dia↔mês trocados; senão usa a data da mensagem; nos dois
    últimos casos devolve um aviso. É aplicada em `toItem` (`purchase-inbox.ts`), então vale para a lista, o formulário, o
    "Salvar", o lote e a checagem de duplicata, inclusive para notas já lidas (sem reler com a IA), e nas sugestões de
    recorrentes. (3) `listSuspiciousPurchaseDates` + card "Compras já lançadas com data suspeita" no topo da Caixa de
    conferência: compras vindas da Caixa (purchase_inbox.purchase_id) cuja data não passa na conferência, com a data provável e
    link para o mês no Relatório de despesas (correção pelo botão Editar).

98. **Parte 92 — Contas recorrentes a pagar e regime de competência no Resultado mensal** (22/12/2026; migrações
    `139` / `supabase/producao/67-contas-recorrentes-competencia.sql` e `140` / `producao/68-competencia-nov-dez-2026.sql`,
    rodar 67, depois 68, ANTES do código). SUBSTITUI os "Itens recorrentes" (Parte 71): `recurring_expenses` desativado,
    `src/lib/recurring.ts`, sugestões da primeira importação, caixa "Despesa recorrente" e "Mover para recorrente" removidos
    (rotas antigas redirecionam para `/contabil/contas-a-pagar`).
    - **Tela** `/contabil/contas-a-pagar` (Módulo gerencial; admin registra, gerente só vê — RLS select
      `is_admin_or_gerente()`, escrita `is_admin()`): controle de CAIXA, vencimentos a partir de jan/2027
      (`PAYABLES_START_MONTH`). Tabelas `payable_templates` (código, grupo consumo|pessoal|administrativas|impostos|distribuicao,
      categoria, valor previsto, dia/mês de vencimento, `competence_rule` mes_anterior|mesmo_mes|rateio_12, `result_kind`,
      `forecast_from`), `payable_bills` (uma por modelo e competência; aberta|paga|cancelada), `payment_accounts`,
      `payroll_provision_staff`. `ensurePayableBills` (`src/lib/payables-generate.ts`) gera mês corrente e seguinte (ao abrir,
      nas ações e no cron); antes de jan/2027 só cria a conta cuja competência já está na previsão do modelo (ex.: Simples de
      nov/2026, vence 20/12) e nunca cria conta cujo pagamento já está lançado e ligado ao modelo. Pagar (`payPayableBill`, `src/lib/actions/payables.ts`) cria compra `source = conta_recorrente`
      (data = pagamento) com linha `competence_date`/`competence_months`/`result_kind`/`payable_template_id`; o previsto passa
      a ser o último pago; "Desfazer" até 30 dias após o fim do mês pago. Regras puras em `src/lib/payables.ts` (20 casos).
    - **Resultado mensal em competência** (`monthly-result.ts`): `purchase_lines.competence_date` (nulo = data da compra,
      espalhamento antigo por prazo de consumo); rateio por `competence_months`; `result_kind` provisao_13/provisao_ferias fica
      fora (pagamento de 13º/férias), distribuicao vai para "(−) Distribuição de lucros" abaixo do lucro + "Lucro depois da
      distribuição". **Previsão**: modelo ativo (despesa/distribuição, sem rateio) sem pagamento nem conta paga/cancelada
      para o mês entra como "(previsto)" (quadro "Resultado provisório"). **Provisão**: 13º = salários/12 × 1,08 desde nov/2026;
      férias = salários × 4/3 / 12 × 1,08 desde jan/2027, pela regra da categoria de pessoal operacional. Compras comuns
      (inclusive DAS de diferencial de alíquota de 11/11) continuam em caixa. Editar do Relatório permite mudar mês de
      competência e tratamento de cada linha.
    - **Correção de nov/dez 2026** (SQL 68, por prefixo de id): cancela 4 lançamentos automáticos duplicados de dezembro
      (Erika, Stays, Neoenergia, transporte), joga itens de outubro para competência out/2026, move pagamentos de dezembro para
      novembro ligando-os aos modelos, reativa os salários de novembro da Josivete e do Paulo (lançamentos automáticos de
      01/12 cancelados por engano pela regra antiga) e marca adiantamentos de 13º como provisao_13.
    - **Revisão de segurança** (migração `141` / `producao/69`): inserir em `purchases`/`purchase_lines` só admin no banco
      (saíram `purchases_insert`, `purchases_gerente_delete_own`, `purchase_lines_insert`); `payPayableBill` confere que a
      conta foi de fato marcada paga (`.select`) e desfaz a despesa se outro clique chegou antes; o gerente não recebe CPF/CNPJ,
      chave PIX, código de barras nem PIX copia e cola, e as 4 tabelas da tela só são lidas direto pelo banco pelo admin
      (o gerente lê pelo servidor, com o cliente do sistema, depois da checagem de papel). A pedido do proprietário, o gerente
      também não vê linha a linha os pagamentos de contas recorrentes: `purchase_restricted(id)` (security definer) esconde
      nas políticas de select de purchases/purchase_lines a compra com source conta_recorrente ou com item ligado a modelo,
      tratamento diferente de despesa ou competência marcada; no Resultado mensal ele recebe só o total e a quantidade das
      contas previstas (`forecast.count`, lista vazia).
      Na tela Contas recorrentes a pagar o gerente não recebe contas/modelos dos grupos pessoal e distribuição nem os
      salários da provisão (filtro em `getPayablesScreen`); `purchase_restricted` cobre também `source = 'recorrente'`
      (lançamentos automáticos antigos) e `purchase_inbox` virou só admin.
    - **Caixa de conferência**: nota parecida com modelo ativo (nome parecido e valor entre 30% e 3× do previsto) ganha
      "⚠ Conta recorrente" e sai do Salvar rápido e do lote (`purchase-duplicates.ts`).
    - **Testado** no banco local: regras puras, migrações 139/140 com dados fictícios de nov/dez, Resultado mensal de nov/2026
      (Ana 1.522,80; provisão 1.339,25; Simples previsto 17.324,07; distribuição 18.500) e dez/2026, tela e pagamento/desfazer
      por navegador com sessão real de admin; gerente vê sem botões.

99. **Parte 93 — "Questões e Respostas": três perguntas sobre o módulo de Gestão** (23/12/2026, sem migração): a página
    `src/app/(admin)/questoes-respostas/page.tsx` manteve o formato de sempre e ganhou as perguntas **20 (Hospedagem)**,
    **21 (Financeiro)** e **22 (Fiscal)**, uma para cada área do menu Gestão, cada uma dividida em assuntos (subtítulos) com
    "de onde vêm os dados / o que o sistema faz / para onde vão". Escritas a partir da leitura (só leitura) do código do outro
    desenvolvedor (`src/app/gestao`, `src/gestao`): telas, tarefas automáticas (03:00 coleta fiscal, 03:15 consumo, 03:30
    lotes/pagamentos da Stays), integrações internas (Stays, contas de consumo, cardápio, Compras; a Gestão só lê, o Módulo
    gerencial não lê a Gestão) e externas (portal nacional da NFS-e — Sefin para emitir e ADN para consultar; SEFAZ-RN/SVRS para a
    NFC-e; distribuição de NF-e/CT-e com Ciência da Operação; BrasilAPI/Minha Receita só para CNPJ; extrato bancário por arquivo
    OFX/Excel; arquivo histórico SIEG). Nada do módulo de Gestão nem o menu lateral foi alterado. Como o texto é escrito à mão,
    revisar as perguntas 20–22 sempre que o módulo de Gestão mudar.

100. **Parte 94 — Contas do mês sem lápis e listas de opções legíveis nos temas escuros** (30/12/2026, sem migração):
    (a) em Contas recorrentes a pagar, as contas do mês perderam o lápis ("Ajustar conta deste mês", `EditBillDialog`
    removido de `payables-panel.tsx`); só "Contas cadastradas" se edita. `saveTemplate` (`actions/payables.ts`) passa
    às contas em aberto do modelo o novo valor previsto e, só se o dia de vencimento mudou, o novo dia no mesmo mês
    (`dueDateFor`). O código de barras/PIX por conta do mês não tem mais tela (a ação `updatePayableBill` ficou sem uso).
    (b) Nos temas escuros as listas nativas (`<select>`, calendário de data, sugestões) abriam com fundo branco e letra
    branca: `globals.css` ganhou `color-scheme: dark` em `.dark`/`.dark-blue` e cores do tema para `select option`/
    `optgroup` — vale para todo `<select>` nativo do app, inclusive os do módulo de Gestão, sem tocar nos arquivos dele.

## Convenções e decisões importantes

- **Modelo de planejamento**: o trabalho de um dia é planejado com um dia de
  antecedência (admin clica em "Amanhã" pra planejar); a aba "Hoje" existe
  para ajustes de última hora e testes. Camareiras sempre veem/atuam em
  "Hoje". **Desde a Parte 21**, a aba padrão ao abrir/retornar pra
  qualquer uma das telas com Hoje/Amanhã (Planejamento Diário, Chegadas &
  Saídas, Mesas do Café) é sempre "Hoje" — nunca fica "lembrando" a última
  aba escolhida.
- **Ambiente local de teste (desde a Parte 08, seção 15)**: `npm run dev`
  na máquina do proprietário roda contra um Supabase **local via Docker**
  (`npx supabase start`), não contra o banco de produção — testar não polui
  mais dados/estatísticas reais. Passo a passo completo em `README.md`
  seção 4. Login admin local: `admin@camareiras.vilacorada.app` /
  `123456`. As credenciais da nuvem ficam em `.env.local.cloud` (não
  versionado) só para o caso raro de precisar rodar local contra produção.
- **Testar uma página admin de verdade precisa de sessão real, não só
  bypass de middleware (desde a Parte 32)**: o truque já usado neste
  projeto de adicionar temporariamente uma rota a `isPublic` em
  `src/lib/supabase/middleware.ts` só funciona pra rotas de API — uma
  página dentro do route group `(admin)` (ou `(camareira)`) tem sua
  própria checagem de sessão em `layout.tsx`, via `getCurrentProfile()`
  (`src/lib/actions/session.ts`), que roda independente do middleware e
  redireciona pra `/login` mesmo com o bypass. Pra testar uma página real
  contra o `next dev` local sem precisar de navegador: login via password
  grant direto contra o GoTrue local (`curl -X POST
  http://127.0.0.1:54321/auth/v1/token?grant_type=password` com
  `apikey`/e-mail/senha do admin local), montar o cookie que o
  `@supabase/ssr` espera (nome `sb-127-auth-token` — derivado do
  hostname `127.0.0.1` da URL local; valor = `"base64-" +
  base64url(JSON.stringify(sessão))`, a sessão sendo o JSON cru devolvido
  pelo GoTrue) e passar esse cookie no `curl`. Mais forte que o bypass de
  middleware porque exercita a autenticação de verdade, ponta a ponta.
- **Migrações do banco**: todo schema novo é adicionado em
  `supabase/schema.sql` (para instalações novas) **e** em um arquivo
  numerado sequencialmente em `supabase/migrations/00N_*.sql` (para rodar no
  projeto Supabase já existente, manualmente, no SQL Editor). Ao adicionar
  um novo valor a um `enum` do Postgres, isso precisa ser feito em duas
  execuções separadas (o Postgres não permite usar um valor de enum recém
  criado na mesma transação em que foi criado) — ver
  `supabase/migrations/003_troca_task_type.sql` como exemplo.
- **Data e hora sempre no fuso oficial de Brasília** (regra geral por
  trás de `src/lib/date.ts`, reforçada por uma auditoria completa do
  projeto na Parte 39): "hoje"/"agora" nunca vem de `new Date()` puro,
  sempre de `nowInBrazil()`. Uma coluna `date` (sem hora, ex.:
  `daily_room_tasks.date`) pode ser comparada direto com uma string
  "YYYY-MM-DD", sem risco nenhum de fuso. Já uma coluna `timestamptz`
  (um instante real, ex.: `created_at`, `paid_at`) exige cuidado redobrado
  em duas situações: (1) **nunca** comparar/filtrar contra uma string de
  data ingênua tipo `` `${dateKey}T23:59:59` `` — o Postgres interpreta
  isso como UTC, e Brasília é UTC-3, então o limite erra por até 3h; usar
  `startOfDayBrasiliaUtc`/`nextDayBrasiliaUtcBoundary` (`src/lib/date.ts`).
  (2) **nunca** fazer `isoString.slice(0, 10)` pra descobrir "em que dia"
  um instante caiu — isso dá o dia em UTC, que já é o dia seguinte pra
  qualquer horário entre 21h e 23h59 em Brasília; usar `dateKeyInBrazil`
  (`src/lib/date.ts`). Vale também para exibição: formatar um timestamp
  com `toLocaleString`/`toLocaleDateString` sem passar `timeZone:
  BRAZIL_TIME_ZONE` explicitamente usa o fuso de quem executa o
  código — em um componente de servidor rodando na Vercel (UTC), isso
  mostra a hora errada pro usuário em Brasília. Um bug real da Parte 39
  (`daysBetween` em `src/lib/stays/derive-planning.ts`) também mostra que
  nem todo bug de data é de fuso horário: `Date.UTC(ano, mês, dia)`
  espera o mês **0-indexado**— um mês vindo direto do split de
  "YYYY-MM-DD" (1-indexado) sempre precisa de `- 1`.
- **Segurança**: `SUPABASE_SERVICE_ROLE_KEY` só é lida em
  `src/lib/supabase/admin.ts`, importado exclusivamente por Server Actions
  (`"use server"`); nunca é usada em componentes `"use client"`. Variáveis
  `NEXT_PUBLIC_*` são as únicas expostas ao navegador. RLS ativa em **todas**
  as tabelas (checado manualmente: contagem de `create table` bate com
  contagem de `alter table ... enable row level security` em
  `supabase/schema.sql`) — admin tem acesso total, cada papel só ao que é
  seu/disponível.
- **Vulnerabilidade crítica do Next.js corrigida** (não introduzida por
  nenhuma parte deste projeto — só detectada ao instalar
  `@react-pdf/renderer`/`resend` na Parte 06, via `npm audit`): execução
  remota de código não autenticada, presente até a 16.3.2. Atualizado para
  `next@16.3.5` / `eslint-config-next@16.3.5` (pin exato, sem `^`, mesmo
  padrão já usado para `react`/`react-dom`) logo em seguida, mais
  `npm audit fix` para as demais vulnerabilidades restantes (todas em
  dependências transitivas de ferramentas de desenvolvimento — CLI do
  shadcn e ESLint —, nunca no bundle do app). `npm audit` limpo
  (0 vulnerabilidades) depois disso.
- **Transições de estado sensíveis via função `security definer`, não via
  policy de UPDATE combinada**: sempre que uma linha precisa passar por mais
  de um estado (ex.: pendente → selecionada → resolvida/concluída) e mais de
  um papel/usuário participa da transição, implementar como função SQL
  `security definer` com checagem explícita de papel no início (padrão de
  `is_admin()`/`is_manutencao()`, `select_occurrence`/`resolve_occurrence`,
  `claim_maintenance_category`/`complete_maintenance_*`), nunca como uma
  policy de UPDATE só cujo `with check` tente cobrir várias transições ao
  mesmo tempo — isso já causou um bug real em produção (ver PRD parte02,
  seção 4.1) porque o Postgres nem sempre valida esse tipo de `with check`
  combinado do jeito esperado, e o erro só aparece em teste real, não em
  `npm run build`/`lint`.
- **Sempre checar `.error` de `supabase.rpc(...)` em Server Actions**: um
  `await supabase.rpc(...)` sem checar `{ error }` engole silenciosamente
  qualquer falha (função inexistente porque a migration não rodou,
  permissão negada etc.) e a action continua retornando `{ success: true }`
  — a UI mostra "salvo com sucesso" mesmo sem nada ter mudado no banco. Já
  aconteceu de verdade (reordenação de itens em Parte 03, seção 10) e só
  apareceu em teste manual, não em `npm run build`/`lint`. Sempre capturar
  o `error` do retorno de `.rpc()` e devolver `{ error: error.message }`
  quando existir, igual já é feito para `.insert()`/`.update()`. **A mesma
  regra vale pra `.upsert()`/`.insert()`/`.update()` direto, não só
  `.rpc()`**: o bug de sincronização de mesas da Parte 28 foi exatamente
  isso — um `.upsert()` continuou gravando uma coluna que uma migration
  tinha removido, o erro nunca era checado, e a alocação de suítes falhava
  silenciosamente em produção. Vale auditar **todos** os pontos de escrita
  de uma função sempre que uma coluna que ela grava for removida/renomeada
  por uma migration nova, não só assumir que a prática geral de checar
  `.error` já cobre o caso.
- **Mudança de regra de cálculo nunca deve zerar retroativamente um valor
  já calculado** (pedido explícito do proprietário, Parte 27): quando uma
  regra muda e passa a depender de um dado que datas passadas não têm
  (porque foram calculadas antes da regra nova existir), a mudança só deve
  valer a partir da data em que esse dado passa a existir de verdade — não
  faz sentido mostrar zero num valor que já tinha sido calculado
  corretamente antes, só porque falta informação pra aplicar a regra nova
  retroativamente. Na prática, isso significa usar uma coluna **anulável**
  (não um valor padrão como `0` ou `false`) pra guardar o resultado da
  regra nova, e cair de volta pra regra antiga sempre que essa coluna for
  `null` pra uma data — `null` e "zero de verdade" precisam ser
  distinguíveis. Caso de origem: `daily_breakfast_settings.eligible_suites_count`
  (migration `039_eligible_suites_nullable_fallback.sql`) — ver Parte 27.
- **Fonte de títulos**: "The Seasons" (paga, foundry My Creative Land) não
  foi licenciada ainda — o app usa Playfair Display (Google Fonts) como
  substituta. Trocar em `src/app/layout.tsx` quando os arquivos forem
  adquiridos.
- **Primeiro usuário admin**: não é criado pelo app (a tela "Usuários" só
  cria camareiras e funcionários de manutenção) — precisa ser criado
  manualmente uma única vez via painel do Supabase. Passo a passo no
  `README.md`.
- **Recibo por e-mail** (Parte 06, ver `src/lib/actions/room-bills.ts`):
  `RESEND_API_KEY` é obrigatória por variável de ambiente — sem ela o
  envio automático falha silenciosamente (é "melhor esforço" por design) e
  fica marcado como não enviado. O e-mail de destino (contabilidade) **não**
  é variável de ambiente — é configurável pelo admin na própria tela
  "Consumo por quartos" (tabela `receipt_settings`, singleton). Domínio de
  envio verificado no Resend: `consumos.vilacorada.com.br` (subdomínio
  dedicado, separado do domínio principal do site, seguindo a prática
  recomendada de isolar a reputação de envio de e-mail transacional);
  remetente padrão `recibos@consumos.vilacorada.com.br`, sobrescrevível por
  `RECEIPT_FROM_EMAIL` se precisar trocar.

- **Rolagem horizontal no celular (30/11/2026)**: tabela larga dentro de `grid`/`flex` não rolava (o item da grade
  esticava até a largura da tabela e o cartão/acordeão com `overflow-hidden` cortava o resto — ex.: matrizes de
  consumo de uma conta fechada e o botão "Lançar consumo adicional" fora da tela). Corrigido de forma geral em
  `src/app/globals.css` (camada base): todo filho de `.grid`/`.flex` que contém uma área rolável (`overflow-x-auto`,
  `overflow-auto` ou o `Table` do shadcn) recebe `min-width: 0`. Regra para telas novas: tabela larga sempre dentro de
  um `div` com `overflow-x-auto`; o resto a regra global resolve. Verificado com o Edge em modo celular (390 px), com
  sessão real, em todas as telas do admin e da camareira, e com uma conta de 11 colunas de frigobar e 10 comandas.

## Parte 02 do projeto: módulo de Manutenção (implementada e mesclada em `main`)

> Requisitos completos (texto integral do proprietário) + changelog
> detalhado de decisões/desvios em `PRD_Camareiras_parte02.md` (seção 4) —
> ler antes de mexer em qualquer parte deste módulo, pois tem detalhes finos
> (ex.: os dois checklists por trabalho de manutenção preventiva) que não
> cabem neste resumo.

**Objetivo**: controle de manutenção corretiva (ocorrências imediatas
identificadas pelas camareiras) e preventiva (agenda recorrente por
categoria/item), com um novo papel de usuário "Funcionário de Manutenção".

**Status**: implementação completa, testada em localhost pelo proprietário
com sucesso (fluxo de ocorrências corretivas e de manutenção preventiva,
ambos ponta a ponta), **mesclada em `main` via PR #1 e implantada em
produção**. O banco de dados já estava pronto antes do merge (as migrations
foram rodadas contra o mesmo projeto Supabase único usado por local e
produção — ver nota abaixo).

### O que foi construído (mapa rápido de arquivos)

- **Papel novo**: enum `user_role` ganhou `manutencao`; rotas do
  funcionário de manutenção ficam em `src/app/manutencao/` — **pasta real,
  não route-group** (um route-group `(manutencao)` foi tentado primeiro e
  colidiu com `/ocorrencias` do admin porque parênteses não viram segmento
  de URL; lição: ao criar um papel novo com prefixo de URL próprio, usar
  pasta real, não `(grupo)`). Layout em `src/app/manutencao/layout.tsx`.
- **Tela "Camareiras" → "Usuários"**: `src/app/(admin)/usuarios/` (antes
  `camareiras/`); Server Actions em `src/lib/actions/users.ts` (antes
  `camareiras.ts`) — `createUser`/`updateUser`/`resetUserPassword`/
  `deleteUser`, todas aceitam `role: "camareira" | "manutencao"`.
- **Ocorrências de manutenção com ciclo de vida** (pendente → selecionada →
  resolvida): `src/lib/actions/occurrences.ts`
  (`getManutencaoOccurrences`/`selectOccurrence`/`resolveOccurrence`), tela
  `src/app/manutencao/ocorrencias/`; admin vê status/horários em
  `/ocorrencias`, coluna "Resolvidas" em `/ocorrencias/historico` e
  "Ocorrências resolvidas" em `/historico` geral.
- **Manutenção Preventiva**: tabelas `maintenance_categories`/
  `maintenance_items`/`maintenance_completions`; Server Actions em
  `src/lib/actions/maintenance.ts`; labels/periodicidade em
  `src/lib/maintenance.ts`. Cada item guarda seu ciclo atual
  (`next_due_date`/`status`/`selected_by`) e, ao ser concluído, grava uma
  linha em `maintenance_completions` (histórico) e agenda a próxima data —
  não existe tabela de agendamentos pré-gerados. CRUD do admin: aba
  "Manutenção Preventiva" em `src/app/(admin)/checklists/
  maintenance-preventiva-panel.tsx`. Tela do funcionário
  (`src/app/manutencao/preventiva/`): cards por **categoria + semana**
  (semana corrente no topo, semanas atrasadas ainda não resolvidas abaixo),
  link para checklist em `[categoryId]/[weekStart]/` com as duas seções
  (não técnico marcável / técnico externo com nome + conclusão), e tabela
  somente-leitura "Próximas quatro semanas". Dashboard do admin
  (`src/app/(admin)/manutencao-preventiva/`): tabela única "Pendentes,
  selecionadas e concluídas, esta semana" + "Planejamento semanal"
  (filtrável, com link por semana para `semana/[weekStart]/`).
  Componentes compartilhados: `src/components/shared/week-maintenance-table.tsx`
  e `src/components/shared/weekly-planning-table.tsx`.
- Item de menu do admin "Checklists & ocorrências manutenção" renomeado
  para **"Listas"**.
- **As migrations já estão aplicadas no banco** — `008_funcionario_manutencao.sql`,
  `009_fix_manutencao_occurrence_rpc.sql`, `010_manutencao_preventiva.sql`
  e `011_manutencao_preventiva_por_semana.sql`, além de
  `012_toggle_check_rpc.sql`, `013_reorder_items.sql` e
  `014_maintenance_start_dates.sql` da Parte 03 (seção 10) — todas rodadas
  manualmente no SQL Editor. **Nota (atualizada na Parte 08, seção 15)**:
  isso valia porque, até 15/09/2026, este projeto usava **um único
  projeto Supabase** para local e produção (mesma `NEXT_PUBLIC_SUPABASE_URL`/
  chaves em Development, Preview e Production na Vercel). Migrations
  rodadas manualmente no SQL Editor da nuvem continuam sendo o processo
  para **produção** (Development/Preview/Production na Vercel continuam
  compartilhando o projeto Supabase da nuvem entre si — isso não mudou).
  O que mudou foi só o **dev local fora da Vercel** (`npm run dev` na
  máquina do proprietário): passou a rodar contra um Supabase isolado via
  Docker (ver Parte 08 e `README.md` seção 4), não mais contra o banco de
  produção — então uma migration nova agora precisa ser aplicada nos dois
  lugares: no SQL Editor da nuvem (produção) e manualmente no Postgres
  local (`docker exec ... psql ... -f - < supabase/migrations/0NN_*.sql`),
  se quiser testá-la localmente antes.

### Lição de arquitetura (a mais importante desta parte)

Um bug real apareceu em teste (não em `npm run build`/`lint`): uma policy
de RLS de UPDATE cobrindo duas transições de estado ao mesmo tempo
(selecionar + resolver) falhava no `with check` do Postgres ao tentar
resolver uma ocorrência já selecionada. A correção — e o padrão adotado daí
em diante para toda transição de estado sensível — foi usar funções SQL
`security definer` com checagem explícita de papel (`select_occurrence`/
`resolve_occurrence` para ocorrências;
`claim_maintenance_category`/`complete_maintenance_nao_tecnico`/
`complete_maintenance_tecnico` para manutenção preventiva), o mesmo padrão
já usado por `is_admin()`/`is_manutencao()`. Ver detalhe completo em
`PRD_Camareiras_parte02.md` seção 4.1, e a regra geral já incorporada em
"Convenções e decisões importantes" acima — **vale para qualquer parte
futura do projeto, não só esta**.

### Regras específicas desta parte 02 (histórico — válidas durante o desenvolvimento pré-merge)

- Não mudar nada fora do escopo de manutenção sem pedir autorização antes
  ao proprietário (instrução explícita dele em `PRD_Camareiras_parte02.md`
  seção 2.3) — restrição que valeu até o merge/deploy (já concluídos); não
  se aplica mais às iterações normais pós-merge (ex.: Parte 03, seção 10).
- Identidade visual mantida igual à parte 1 — nenhuma paleta, tema ou
  componente visual novo foi introduzido.

## Skills e agents instalados a usar neste projeto

Instalados globalmente em `~/.claude/skills` e `~/.claude/agents` (via
`claude-code-templates`), disponíveis em qualquer sessão. Neste projeto,
aplicar proativamente:

- **Skill `supabase-postgres-best-practices`**: consultar ao criar/alterar
  tabelas, índices, políticas de RLS ou queries em `supabase/schema.sql`,
  `supabase/migrations/*.sql` e nas Server Actions de `src/lib/actions/`.
- **Skill `security-audit`**: rodar antes de qualquer deploy/push relevante,
  além da checagem manual já feita (chave `SUPABASE_SERVICE_ROLE_KEY`
  isolada, RLS ativa etc.).
- **Skill `frontend-design`**: consultar ao criar/redesenhar telas ou
  componentes visuais em `src/app/` e `src/components/`.
- **Agent `code-reviewer`**: acionar para revisão de mudanças antes de
  commit/push em funcionalidades sensíveis (Server Actions, RLS, auth).
- **Agent `code-explorer`**: acionar para mapear como uma funcionalidade
  existente funciona antes de alterá-la, em vez de vasculhar o código
  manualmente.

As skills `stripe-integration` e `micro-saas-launcher` também foram
instaladas globalmente mas não se aplicam ao escopo atual deste projeto
(não há pagamentos nem modelo de negócio SaaS aqui); ficam disponíveis caso
o escopo mude no futuro.

## Onde encontrar cada coisa

- `PRD_modelo_simplificado.md` — modelo contábil SIMPLIFICADO (Parte 71, vigente desde 01/11/2026: sem estoque, compras como despesa do mês); substitui, para o resultado, o modelo do PRD abaixo.
- `PRD_compras&contabil.md` — requisitos e histórico do Módulo Contábil antigo (seções 22 a 32);
  `PLANO_DEPLOY_PRODUCAO.md` — deploy, ensaio e rollback; `supabase/producao/` — SQL pronto.
- `src/lib/actions/ledger.ts`, `ledger-reports.ts`, `expenses.ts`, `products.ts`, `expiry.ts`,
  `inventory-*.ts`, `cost-accounting.ts`, `report-export.ts`, `authz.ts` — Server Actions do módulo contábil.
- `src/app/(admin)/contabil/` (hub, `listas/`, `demonstrativos/`), `compras/`, `despesas/`,
  `operacional/`, `sincronizacao/`, `integracao/` — telas novas do admin/gerente.

- `PRD_Camareiras_parte01.md` — requisitos completos + changelog detalhado
  da parte 1 (já implementada).
- `PRD_Camareiras_parte02.md` — requisitos completos do módulo de
  Manutenção (parte 2, implementada e testada, ver seção acima) +
  changelog de decisões/desvios (seção 4).
- `PRD_regrasdenegocio.md` — regras de negócio da integração com a API da
  Stays (**implementada e em produção desde a Parte 11, com extensões até
  a Parte 28**): regra de preferência admin-vs-sincronização (inclusive as
  lápides de exclusão e a sincronização forçada/não-forçada sob demanda),
  regras de Arrumação/Troca por duração da reserva, Saída com Chegada/
  Somente Saída/Somente Chegada, Chegadas & Saídas, a regra de
  preenchimento das mesas do café por proximidade da vista do mar
  (refinada na Parte 24: só a Mesa 7 aceita mais de uma suíte) e a busca
  de reservas a partir de ontem pra não perder saídas de hoje (Parte 23).
  Ler antes de mexer em qualquer parte dessa integração — cada seção tem
  notas de implementação datadas marcando o que já mudou desde a versão
  original do documento.
- `README.md` — setup local (Docker/Supabase local desde a Parte 08, seção
  15), deploy na Vercel, variáveis de ambiente.
- `supabase/schema.sql` / `supabase/seed.sql` — schema e dados iniciais.
- `supabase/migrations/` — alterações incrementais do banco, em ordem
  (aplicadas manualmente na nuvem; começam em `002`, não existe `001`).
- `supabase/config.toml` — config do Supabase CLI para o banco local
  (Parte 08); `[db.migrations]`/`[db.seed]` ficam desabilitados de
  propósito, ver nota na Parte 08 (seção 15).
- `src/app/(admin)/` — telas do proprietário/admin.
- `src/app/(admin)/checklists/` — submenu "Listas" (ver Parte 03, seção 10):
  `page.tsx` é o menu vertical; `[type]/` (arrumação/troca/preparação),
  `ocorrencias/`, `manutencao-preventiva/`, `quartos/`, `frigobar/`,
  `poolbar/` e `mesas/` (só a aba "Layout & mesas") são as subtelas, cada
  uma com `<BackLink>`.
- `src/app/(admin)/mesas/gerenciar/` — tela "Mesas do café" do menu
  principal: alocação de suítes por mesa via diálogo
  (`table-assignment-dialog.tsx`, aberto ao clicar numa mesa do layout —
  Parte 26; substitui o antigo `TableRoomAssignments` da Parte 12),
  observação do dia, e "Total de mesas" + os 4 campos de contagem por
  tamanho de mesa — todos somente leitura, sempre calculados na hora a
  partir da alocação suíte↔mesa (Partes 16/17). Não há mais campo de
  hóspedes por mesa digitado pelo admin (Parte 27: hóspedes por suíte
  sempre vêm da Stays) nem cards por mesa (a observação de cada mesa
  individual também está dentro do diálogo agora). O campo "Valor da
  comissão por café servido" (Parte 27) saiu daqui na Parte 35, mudou-se
  pra `/dashboard/comissoes`. **Não** inclui o layout arrastável (mover
  mesa de posição), que é `src/app/(admin)/checklists/mesas/`.
- `src/components/shared/table-layout-canvas.tsx` — desenha o layout de
  mesas (formato, posição); único componente usado tanto pelo editor do
  admin quanto pela visão da camareira, e também pela visão só-leitura de
  `mesas/gerenciar`. Desde a Parte 12 também mostra as suítes alocadas em
  cada mesa (prop `tableRooms`, única fonte de ocupação/hóspedes desde a
  Parte 28 — não há mais fallback pro campo legado `daily_breakfast.guest_count`);
  desde a Parte 20, mesa **ocupada** é a que recebe a cor de destaque do
  tema (mais escura que o fundo nos temas escuros, sólida no claro); desde
  a Parte 26, `onTableClick` (só na visão do admin) abre
  `table-assignment-dialog.tsx`, e `editedTableIds` destaca em amarelo as
  mesas com alguma suíte travada manualmente (`stays_locked`) — prop que a
  camareira nunca recebe, então não vê esse destaque.
- `src/app/(admin)/frigobar/` — tela "Consumo de Bar e Frigobar" do menu
  principal, **só leitura desde a Parte 05** (seção 12): duas abas, "Lista
  de comandas do bar" (`comandas-list-panel.tsx`) e "Consumo por quartos"
  (`frigobar-rooms-panel.tsx`, acordeão por quarto, sem ações) — desde a
  Parte 31, mostra "· isenta" junto da taxa de serviço quando a camareira
  isentou os 10% daquela conta. O card "E-mail da contabilidade" que
  vivia no final desta aba saiu daqui na Parte 35, virou a tela
  "Cadastrar e-mail de envio" em `/dashboard/email-envio`. Desde a Parte
  41, mostra também a forma de pagamento de cada conta paga (`· Pix`,
  `· Cartão de crédito` etc.), tanto na lista "Contas pagas" quanto na
  linha "Última conta paga" de cada suíte — só leitura, escolhida pela
  camareira no momento do pagamento.
- `src/app/(camareira)/comanda/` — tela "Comanda" da camareira (ver Parte
  05): lista de comandas ativas (`page.tsx` + `comandas-list.tsx`) e o
  formulário de pedido, compartilhado entre criar e editar
  (`comanda-form.tsx`, usado por `novo/page.tsx` e `[id]/editar/page.tsx`).
  Desde a Parte 30, a lista mostra "Responsável: X" (quem lançou a
  comanda originalmente, `created_by` — nunca muda numa edição) em vez de
  "Última ação: X", e a numeração "Comanda #N" é o `monthly_number`
  (sequencial pra pousada inteira, reinicia todo mês), não mais o antigo
  `sequence_number` por conta. Desde a Parte 42, o seletor de suíte
  (`comanda-form.tsx`) mostra 2 opções pra uma suíte com a conta dividida
  ("Suíte N — saída de hoje" / "— chegada de hoje") — chave composta
  `room_id::guestSlot`, já que `room_id` sozinho deixa de ser único nesse
  caso; em qualquer outro dia, aparece só 1 opção, igual a sempre.
- `src/app/(camareira)/bar-piscina/` — tela "Consumo por quartos" da
  camareira (renomeada na Parte 05; era "Consumo de Bar da Piscina" na
  Parte 04): acordeão por quarto com os totais de frigobar e bar da
  piscina (só leitura, vem das comandas) e as ações de
  fechar/reabrir/pagar conta, que passaram do admin para a camareira nesta
  mesma parte. Lançamento de frigobar (`consumo-quartos-panel.tsx`)
  sempre aditivo desde a Parte 25: conta aberta soma se a camareira ligar
  "Lançar consumo adicional"; conta reaberta soma por padrão, com "zerar e
  lançar tudo novamente" como opção explícita — nenhuma das duas escolhas
  persiste entre ciclos fechar/reabrir. Desde a Parte 31, o mesmo
  componente tem o botão "Isentar taxa de serviço (10%)" ao lado do valor
  calculado — a taxa não é obrigatória por lei; isentar tira os 10% do
  total daquela conta e da comissão de quem lançou as comandas dela (só
  dessa conta, nenhuma outra é afetada). Desde a Parte 41, confirmar
  "Pagamento efetuado" abre um diálogo pedindo a forma de pagamento (Pix/
  cartão de crédito/cartão de débito/transferência bancária/dinheiro —
  sem valor, sem parcial, sem estorno); e cada suíte tem um botão "Ver PDF
  da conta", habilitado só com a conta `fechada`, que leva a
  `/bar-piscina/conta/[billId]` (PDF gerado na hora, diferente do recibo
  de pagamento — que continua admin-only). Desde a Parte 42, uma suíte com
  Saída com Chegada em andamento (conta do hóspede que sai ainda não paga
  quando o novo chega) aparece como 2 cards separados ("Suíte N — saída de
  hoje" / "— chegada de hoje", com o nome da Stays entre parênteses se
  disponível) — em qualquer outro dia, aparece só 1 card, igual a sempre.
  Uma nota ao lado de "Lançar consumo adicional" avisa se o frigobar do
  hóspede que sai já foi conferido pela camareira no checklist ou ainda
  está pendente (`departureFrigobarStatus`, calculado a partir do status
  da tarefa do dia, sem coluna nova).
- `src/app/(camareira)/` — telas da camareira.
- `src/app/manutencao/` — telas do funcionário de manutenção (pasta real,
  não route-group — ver "Parte 02 do projeto").
- `src/lib/actions/minibar.ts` / `poolbar.ts` / `room-bills.ts` — Server
  Actions do frigobar, dos relatórios de bar da piscina e do ciclo de conta
  por quarto (fechar/reabrir/pagar, agora via RPC `security definer`
  checando `is_camareira()` — ver Parte 05 — + a consulta combinada usada
  em `/frigobar` e `/bar-piscina`). Desde a Parte 31, `room-bills.ts`
  também tem `setServiceChargeWaived` (isenção da taxa de 10%, RPC
  `set_room_bill_service_charge_waived`) e `computeBillTotals` recebe um
  `waived` pra zerar a taxa nos totais quando aplicável. Desde a Parte 41,
  `markRoomBillPaid` recebe a forma de pagamento (RPC `pay_room_bill`
  agora com 2 parâmetros, grava em `room_bills.payment_method`), e
  `getRoomBillReceiptData` foi generalizada pra servir tanto o recibo de
  pagamento quanto o PDF de uma conta fechada ainda não paga (novo, ver
  `src/lib/payment-method.ts` e a rota `/api/room-bills/[billId]/conta`).
  Desde a Parte 42, `getRoomBillsOverview` devolve 1 entrada por **conta**
  não-paga de cada quarto (não mais 1 por quarto) — numa suíte dividida
  (Saída com Chegada, `room_bills.guest_slot`), aparecem 2 entradas; as 4
  Server Actions de ação (`closeRoomBill`/`reopenRoomBill`/
  `markRoomBillPaid`/`setServiceChargeWaived`) e `getOrCreateCurrentBill`
  (`src/lib/room-bills.ts`) ganharam um parâmetro `guestSlot` opcional
  (padrão `'unica'`, preserva o comportamento de sempre).
  `poolbar.ts` > `getPoolbarMonthlySummary` (Resumo Executivo) passou, na
  Parte 32, a devolver petiscos e bebidas separados
  (`PoolbarSplitSummary`) — `getPoolbarConsumptionForPeriod` (Histórico)
  não mudou, continua com o total único.
- `src/lib/actions/comandas.ts` — Server Actions das comandas de bar da
  piscina (Parte 05): `submitComanda`/`editComanda`/`cancelComanda` (via
  RPC `security definer`) e as consultas de leitura `getActiveComandas`
  (lista, com itens já embutidos), `getComandaForEdit`,
  `getRoomsForComandaSelector`. Desde a Parte 30, também
  `getBarCommissionByCamareira` (mês atual/anterior calendário, card
  "Comissão Bar" do Resumo Executivo — não mudou) e
  `getBarCommissionByCamareiraForPeriod` (Histórico, e reaproveitada por
  `getBarCommissionScreenSummary`, Parte 37 — mês corrente/último período
  pro card de bar em "Comissões das camareiras") — comissão de 10% por
  camareira responsável (`created_by`), excluindo comandas canceladas e,
  desde a Parte 31, comandas de contas isentas da taxa de serviço.
- `src/lib/commission-math.ts` — `computeWeightedSuitesCafeCommission`
  (Parte 35), função pura (peso = média entre % de serviços e % de nota)
  que reparte um pote em R$ entre camareiras; separada de
  `src/lib/actions/commission.ts` porque um arquivo `"use server"` só
  pode exportar Server Actions assíncronas. Também exporta
  `EXCLUDED_CAMAREIRA_NAME` (`"admin-camareira"`, Parte 36 — conta de
  teste/ajuste do admin, nunca entra em cálculo de comissão) e
  `closedPeriodRange` (Parte 36 — o "último período fechado" pra comissão
  de suítes e café, que fecha sempre no dia 25, não no fim do mês).
- `src/lib/actions/commission.ts` — Server Actions da comissão de
  serviços nas suítes e no café (Parte 35, com os ajustes da Parte 36):
  `updateCamareiraServiceScore` (nota 0-10 de cada camareira, `profiles.
  service_quality_score`), `getSuitesCafeCurrentMonthEstimate`
  (estimativa ao vivo do mês corrente), `calculateClosedPeriodCommissionStatement`
  (grava o demonstrativo congelado do último período fechado em
  `commission_statements`, chave `period_end`), `getClosedPeriodDemonstrativo`
  (lê o último calculado, combinando com a comissão de bar do mesmo
  período, sempre ao vivo), `getSuitesCafeCommissionForPeriod` (Histórico,
  período arbitrário) e `sendCommissionStatementEmail` (reaproveita o
  e-mail/remetente já usados pro recibo de conta). `getCamareiraRoster`
  (interno, Parte 37/38 — soma camareiras ativas que já existiam até o
  fim do período pedido, via `nextDayBrasiliaUtcBoundary` em
  `src/lib/date.ts`, com quem tem serviço concluído no período mesmo já
  desativada) e `summarizeBarCommissionRows` (em `comandas.ts`) excluem
  `EXCLUDED_CAMAREIRA_NAME` de todo cálculo.
- `src/lib/actions/breakfast-commission.ts` — `getBreakfastCommissionPotForRange`
  (Parte 35), extraído do cálculo que já existia duplicado no Resumo
  Executivo: soma o pote de comissão do café (suítes elegíveis × valor
  por café servido, com fallback e congelamento por mês, Parte 27) num
  intervalo arbitrário de datas.
- `src/lib/commission-statement-pdf.tsx` — gera o PDF do demonstrativo de
  comissões (Parte 35), mesmo padrão `@react-pdf/renderer` do
  `receipt-pdf.tsx`; servido pela rota `/api/dashboard/commission-statement`
  (admin-only) e reaproveitado pelo envio por e-mail.
- `src/lib/room-bills.ts` — helper `getOrCreateCurrentBill` (não é Server
  Action; recebe o client Supabase como parâmetro), usado pelos arquivos de
  actions acima. Desde a Parte 44, também tem `computeBillTotals`/
  `sumLines`/`RoomBillLineItem`/`MinibarRow`/`PoolbarRow` — movidos de
  `src/lib/actions/room-bills.ts` (que só pode exportar Server Actions
  assíncronas) pra cá, pra poder ser reaproveitados também por
  `src/lib/integration/stay-accounts.ts` (API de consumos).
- `src/lib/integration/` (Parte 44) — API externa de consumos
  (`PRD_consumos-api-joao-v1.md`), somente leitura: `auth.ts`
  (`validateServiceToken`, valida o token de serviço contra
  `api_service_tokens`) e `stay-accounts.ts` (monta o objeto "conta" a
  partir dos dados reais do app — ver a tabela de mapeamento e as
  divergências do contrato original na Parte 44/`openapi.yaml`). As 4
  rotas ficam em `src/app/api/integration/v1/` (`rooms`, `stay-accounts`,
  `stay-accounts/[accountId]`, `changes`) — todas checam
  `validateServiceToken` primeiro, `Cache-Control: no-store` sempre.
  Gestão dos tokens (gerar/revogar) é em `/dashboard/api-tokens`
  (`src/lib/actions/api-tokens.ts`), item do menu do Resumo Executivo.
  Histórico de mudanças (`room_bill_change_events`) alimentado
  inteiramente por trigger no banco (migration `048`), não por código —
  ver Parte 44 pro porquê. Contrato descrito em `openapi.yaml` (raiz do
  repo), incluindo a seção de divergências do documento original.
- `src/components/ui/accordion.tsx` — wrapper de `@base-ui/react/accordion`
  (ver Parte 04), usado nas telas de bar/frigobar.
- `src/components/shared/comanda-detail-dialog.tsx` — modal de
  visualização dos itens de uma comanda (Parte 05), reaproveitado pela
  tela da camareira e pela aba "Lista de comandas do bar" do admin.
- `src/components/shared/quantity-stepper.tsx` — seletor de quantidade
  +/- (Parte 05, extraído como componente compartilhado na Parte 08):
  usado na comanda de bar e em todo lançamento de frigobar pela camareira
  (`checklist-detail.tsx` e `consumo-quartos-panel.tsx`).
- `src/components/shared/checklist-detail.tsx` — o checklist de uma tarefa
  (arrumação/troca/saída-chegada/somente saída/somente chegada), com
  frigobar, ocorrências e observações; movido pra cá na Parte 10 (antes
  vivia só dentro de `(camareira)/tarefas/[taskId]/`) porque passou a ser
  usado também pela visão somente-leitura do admin em
  `(admin)/dashboard/tarefas/[taskId]/` — o mesmo componente já é
  automaticamente somente-leitura quando `task.status === 'concluido'`. A
  prop `minibar` é opcional, mas desde a Parte 24 a visão do admin **também
  passa essa prop** (reverte a decisão original da Parte 10 de escondê-la
  ali — ver Parte 24 pro motivo). Desde a Parte 45, a conta certa pra
  lançar frigobar (prop `minibarGuestSlot`) não é mais decidida aqui —
  vem resolvida da página (`resolveAutoMinibarGuestSlot`, ver
  `src/lib/room-bills.ts`), que olha as contas que já existem pra suíte
  em vez de adivinhar pelo tipo de checklist (a versão antiga, baseada em
  `task.task_type === 'preparacao'`, criava uma conta fantasma sempre que
  a divisão de conta acontecia num serviço que não fosse Saída com
  Chegada).
- `src/app/(camareira)/tarefas/tasks-board.tsx` — cancelar a própria
  escolha de uma suíte (Parte 24, `cancelClaim`/`cancel_own_claimed_task`)
  fica no mesmo componente que já mostrava "Meus quartos"/"Disponíveis
  para escolher" desde a Parte 10.
- `src/app/(admin)/dashboard/` — Resumo Executivo. Desde a Parte 32,
  `page.tsx` só busca dados dos 5 cards de "Consulta rápida do mês
  corrente" ("Comissão Suítes e Café"/"Comissão Bar" desde a Parte 35,
  antes "Comissão do mês"/"10% bar total") e renderiza o menu (mesmo
  padrão de `/checklists`, também com `<SyncStaysAllButton>` desde a
  Parte 34) — o resto virou telas próprias, cada uma com
  `<BackLink href="/dashboard">`: `servicos-suites/` (suítes de hoje/
  amanhã + serviços dos últimos 7 dias, usa `service-log-table.tsx`),
  `suites-disponiveis/` (Parte 33, ver abaixo), `consumo-frigobar/`,
  `consumo-bar/` (petiscos/bebidas separados), `comissoes/` (renomeada de
  `comissao-bar/` na Parte 35 — ver abaixo) e `email-envio/` (novo na
  Parte 35, último item do menu). `monthly-chart.tsx` (o gráfico "Totais
  do mês") foi excluído na Parte 32, sem uso desde então.
- `src/app/(admin)/dashboard/comissoes/` — "Comissões das camareiras"
  (Parte 35; antes "Comissão de 10% do bar por camareira" em
  `comissao-bar/`): duas seções — a tabela de bar
  (`camareira-bar-commission-table.tsx`, Parte 30; colunas "Mês corrente
  (estimativa)"/"Último período (Mês)" desde a Parte 37, sempre
  recalculada ao vivo, sem botão "Calcular" — a comissão de bar não tem
  nenhuma nota editável que precise ser capturada num instante) e o card
  "Comissão de serviços nas suítes e no café"
  (`suites-cafe-commission-panel.tsx`), com o campo "Valor da comissão
  por café servido" (vindo de `/mesas/gerenciar`), a tabela de estimativa
  ao vivo do mês corrente (nota editável via `QuantityStepper`, exceto pra
  "admin-camareira", excluída desde a Parte 36) e o botão "Calcular
  comissão do último período" (Parte 36 — fecha sempre no dia 25, não no
  fim do mês; gera o demonstrativo, com PDF e envio por e-mail). Desde a
  Parte 37, uma camareira que deixou de ser usuária do sistema continua
  aparecendo nas duas tabelas/no demonstrativo pra qualquer período em
  que ela de fato trabalhou.
- `src/app/(admin)/dashboard/email-envio/` — "Cadastrar e-mail de envio"
  (Parte 35): card "E-mail de envio" (`email-envio-settings.tsx`, movido
  de `frigobar/frigobar-rooms-panel.tsx`), mesmo e-mail usado pro recibo
  de conta paga (Parte 06) e pro demonstrativo de comissões (Parte 35).
- `src/app/(admin)/dashboard/suites-disponiveis/page.tsx` — "Suítes vagas
  e limpas, disponíveis para alugar" (Parte 33): duas listas (limpas/
  sujas) calculadas ao vivo a partir de `daily_room_tasks` — suíte com
  serviço de hoje em Troca/Arrumação/Saída com Chegada/Somente Chegada
  fica de fora (ocupada); com Somente Saída, entra como limpa/suja
  conforme o status; sem nenhum serviço hoje (já vaga), olha a última
  tarefa registrada de qualquer tipo e só considera limpa se for
  especificamente uma Somente Saída concluída — ver Parte 33 pro
  raciocínio completo da regra.
- `src/app/(admin)/dashboard/service-log-table.tsx` e
  `src/app/(admin)/historico/history-tables.tsx` — Início/Término/Duração
  do card "Serviços dos últimos 7 dias" e "Duração média" por camareira no
  Histórico (Parte 22, a partir de `daily_room_tasks.claimed_at`/
  `finished_at`); `history-tables.tsx` também tem o cálculo de comissão
  por suíte elegível com fallback/congelamento histórico (Parte 27), e
  desde a Parte 32 a tabela "Por camareira" está dividida em dois cards
  (serviços; e ocorrências + "Comissão Bar" + "Comissão Suítes e Café",
  Parte 35 — a primeira vindo de `getBarCommissionByCamareiraForPeriod`,
  a segunda de `getSuitesCafeCommissionForPeriod`, ambas sempre ao vivo
  pro período do filtro). A coluna "Comissão (R$)" do card "Resumo
  diário" também foi renomeada "Comissão Suítes e Café" na Parte 35, sem
  mudar de cálculo.
- `src/lib/receipt-pdf.tsx` — gera o PDF de uma conta sob demanda, sem
  persistir arquivo (Parte 06); usado pelo e-mail automático e pela rota
  `/api/room-bills/[billId]/receipt` ("Ver PDF" do admin, só contas
  pagas) e, desde a Parte 41, também por `/api/room-bills/[billId]/conta`
  (PDF de uma conta fechada ainda não paga, acessível à camareira) — o
  subtítulo do PDF (`statusLabel`/`statusDate`) muda conforme o status.
- `src/app/(camareira)/bar-piscina/pix/[roomId]/` — tela de pagamento por
  PIX da camareira (Parte 06): QR code estático (`public/pix-qrcode.png`)
  + valor total da conta.
- `src/lib/date.ts` — todo o tratamento de data/hora do app, sempre no
  fuso de Brasília (ver "Data e hora sempre no fuso oficial de Brasília"
  acima): `nowInBrazil`/`todayKey`/`tomorrowKey`/`yesterdayKey`/
  `daysAgoKey`/`monthsAgoKey`/`addDaysKey`/`mondayKey`/`fridayKey` (datas
  de calendário), `formatDateTimePt`/`formatTimePt`/`dateKeyInBrazil`
  (Parte 39 — timestamp real → hora/data em Brasília, nunca fatiar a
  string),`startOfDayBrasiliaUtc`/`nextDayBrasiliaUtcBoundary` (Parte
  38/39 — limites de intervalo pra filtrar uma coluna `timestamptz`),
  `monthYearLabelPt` (Parte 35, "Setembro de 2026"),
  `durationMinutes`/`formatMinutesPt`/`formatDurationPt`/
  `effectiveServiceStart` (duração de serviço, Parte 22).
- `src/lib/actions/` — Server Actions (toda escrita no banco).
- `src/lib/stays/` — integração com a API da Stays (Parte 11 + Parte 13):
  `client.ts` (busca de reservas + `getStaysClientName` pro nome do
  hóspede), `troca-schedule.ts` (fórmula de troca por noites),
  `derive-planning.ts` (deriva o tipo de trabalho de um quarto/dia a
  partir das reservas, e exporta `daysBetween`) e `derive-breakfast.ts`
  (algoritmo de distribuição suíte→mesa por proximidade da vista do mar,
  Parte 13, e `computeTableSizeCounts`, os 4 campos de contagem calculados
  na hora a partir da alocação suíte↔mesa, Parte 16) — todos
  puros/testáveis isolados, sem Server Action neles.
  `src/lib/actions/stays-sync.ts` é quem efetivamente grava no banco:
  `syncStaysPlanning` (Planejamento Diário), `syncStaysArrivalsDepartures`
  (Chegadas & Saídas) e `syncStaysBreakfastTables` (Mesas do Café), todas
  via cliente admin/service-role, todas aceitando `{ force?: boolean }`
  (Parte 14) — sem `force`, respeitam `stays_locked`/lápides normalmente;
  com `force: true`, ignoram (mas nunca ignoram um serviço já reivindicado
  por uma camareira). Todas buscam reservas a partir de **ontem**, não de
  hoje, pra não perder saídas cujo check-out cai exatamente na data
  consultada (Parte 23). Desde a Parte 43, `syncStaysPlanning` também
  liga a conta de bar/frigobar de cada suíte ocupada à reserva ativa da
  Stays (`syncRoomBillForActiveReservation`, `stays_reservation_id`) —
  dividindo a conta em duas (mesmo mecanismo `guest_slot` da Parte 42)
  sempre que detecta troca de ocupante, seja Saída com Chegada no mesmo
  dia ou uma suíte vaga por alguns dias entre hóspedes. Roda sempre, com
  ou sem `force`, já que não é uma preferência do admin, é integridade de
  cobrança. Desde a Parte 46, `cleanupStaleBills` (dentro da mesma função)
  nunca apaga a conta de quem faz check-out **hoje**, mesmo zerada — só a
  partir de amanhã — e, se esse hóspede já tem reserva ativa em outra
  suíte hoje (trocou de quarto), a conta antiga é marcada
  `available_for_new_orders = false`, saindo do seletor de "novo pedido"
  de comanda (`getRoomsForComandaSelector`, `comandas.ts`) sem deixar de
  existir/aparecer em "Consumo por quartos". `syncStaysAll(options?)`
  (Parte 34) só chama as
  três em sequência, repassando o mesmo `force` — é o que
  `src/app/(admin)/dashboard/sync-stays-all-button.tsx` chama (dois
  botões: "Sincronização Stays Total - sobrescreve alterações inseridas
  pelo Admin", `force: true`, e "Sincronização Stays Parcial - preserva
  alterações inseridas pelo Admin", `force: false`), único gatilho manual
  desde a Parte 34 — antes existia um `sync-stays-button.tsx` próprio em
  cada uma das três telas, removidos nessa parte por serem sempre
  redundantes com o gatilho único. **E** roda automaticamente 1x/dia via
  `src/app/api/cron/stays-sync/route.ts` + `vercel.json` (sempre sem
  `force`) — ver Parte 14. `syncStaysBreakfastTables` também grava
  `eligible_suites_count`/`commission_value_snapshot` em
  `daily_breakfast_settings` a cada execução, base do cálculo de comissão
  (Parte 27), lido por `getBreakfastCommissionPotForRange`
  (`src/lib/actions/breakfast-commission.ts`, Parte 35) pra somar o pote
  de comissão do café num intervalo arbitrário — usado pelo Resumo
  Executivo, pelo Histórico e pela nova tela "Comissões das camareiras".
- `src/lib/task-type.ts` — rótulos centralizados dos tipos de trabalho
  (Arrumação/Preparação Chegada/Troca) — mudar aqui reflete em todo o app.
- `src/components/shared/back-link.tsx` — link "← Voltar" reutilizável,
  usado nas subtelas de "Listas" e no detalhe de tarefa da camareira.
- `src/app/(admin)/questoes-respostas/page.tsx` — guia de referência em
  linguagem simples pra quem opera o app no dia a dia (Parte 18; revisado
  por completo na Parte 29, e de novo nas Partes 30-33 — comanda
  "responsável" e comissão de 10%, isenção da taxa, e a reestruturação
  inteira do Resumo Executivo). Desde a Parte 40, 12 perguntas (era 10):
  a 10 ("Suítes vagas e limpas, disponíveis para alugar") e a 11 ("Como
  funciona o cálculo das comissões das camareiras?") saíram de dentro da
  pergunta 9 (Resumo Executivo) e viraram perguntas próprias, com a 11
  explicando também o "último período fechado" (dia 25) comum às duas
  comissões — Histórico virou pergunta 12. Conteúdo escrito à mão, não
  gerado a partir do código, então precisa ser revisado manualmente
  sempre que uma parte futura mudar algo que uma das perguntas descreve.
