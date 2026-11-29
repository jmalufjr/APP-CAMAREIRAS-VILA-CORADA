# PRD — Escala de Trabalho das camareiras

> Texto original do proprietário (29/11/2026), salvo antes de qualquer implementação.

Vamos implementar a "Escala de Trabalho" das camareiras.
Será uma tela do admin, gerente operacional e das camareiras, em que o sistema manterá uma escala de trabalho sempre das quatro semanas seguintes e editável pelo admin e gerente operacional, edição essa que deve ser preservada pela sincronização parcial (a que preserva as edições) e deve ser baseada em cinco diferentes tipos de trabalho em que as camareiras serão alocadas semanalmente, devendo haver uma regra de rodízio entre as camareiras, de modo que todas rodem por todos os cinco diferentes tipos de serviço. Cada serviço tem um horário de chegada das camareiras, que também deve ser editável pelo admin e gerente operacional.

## Tipos de serviço iniciais

Inicialmente

1) Suites; horário de chegada da camareira 8:30, horário de saída 17:54.
2) Cozinha, Café da manhã e bar da piscina; horário de chegada da camareira 6:30.
3) Ajuda na Cozinha, no Café da manhã e bar da piscina todos os dias; na lavanderia aos domingos e segundas-feiras; horário de chegada da camareira 6:30, horário de saída 15:54.
4) Lavanderia; horário de chegada da camareira 7:30, horário de saída 16:54.
5) Ajuda geral; horário de chegada da camareira 7:30.

A carga de trabalho diário é de 8:24 minutos (cinco dias por semana) de modo que a jornada de trabalho semanal é de 42 horas.

## Lista inicial de Camareiras e folgas fixas

1) Josivete, folga segunda e terça.
2) Viviane, folga terça e quarta.
3) Regiane, folga quarta e quinta.
4) Neiva, folga quinta e sexta.
5) Karolina, folga sexta e segunda.
6) Geovana, folga sábado e segunda.

## Telas

1) a camareira deve ter uma tela, no final do seu menu principal, apenas de leitura em que são mostradas apenas as escalas das próximas 4 semanas;
2) o admin e o gerente operacional deve ter uma tela, no módulo operacional, logo embaixo do menu "Comissão das Camareiras", com a escala de trabalho editável das próxima 4 semanas;
3) apenas na tela do admin e do gerente operacional, no topo dela, deverá ter um card com a lista de camareiras (dos nomes), com as folgas fixas de cada uma (já na nova escala 5x2), em que tais usuários (admin e gerente) podem adicionar ou excluir camareiras e editar os dias de folga fixa. A edição por um deles é mostrada automaticamente na tela do outro. Abaixo da lista de camareiras, deve haver um card editável dos tipos de serviço, começando com os acima descritos, podendo excluir e adicionar tipos de serviços novos, bem como editar alterando a descrição dos serviços existentes. Abaixo do card de tipos de serviço, sera colocada a tabela de escala de trabalho das camareiras para as próximas 4 semanas.
4) todas as telas: das camareiras, do admin e do gerente, devem mostrar as folgas fixas e quinzenal obrigatória aos domingos, ou seja, em cada semana (das quatros que são mostradas) deve ter abaixo da tabela o nome de cada camareira com os dias de folga fixa e em seguida da folga quinzenal obrigatória aos domingos para as camareiras que tiverem esse tipo de folga naquela semana. Exemplo: se uma camareira x tem naquela semana a folga quinzenal obrigatória no domingo e suas folgas fixas são terça-feira e quinta-feira, então a sua linha ficaria assim: camareira x, terça-feira, quinta-feira, domingo. Se não tiver folga quinzenal obrigatória aos domingos, então ficaria: camareira x, terça-feira, quinta-feira.

## Forma de cálculo

Cada camareira será designada para um tipo de serviço por uma semana inteira, somente alternado para outro serviço na semana seguinte, de modo que cada camareira executa todos os tipos de serviço existentes, em esquema de rodízio, até que possa repetir um mesmo tipo de serviço. Por exemplo, se a camareira Josivete numa semana foi designada para o tipo de serviço Suites, na semana seguinte ela deve ser designada para outro tipo de serviço e assim por diante semana por semana. O sistema deve distribuir as camareiras nos tipos de serviço respeitando as folgas fixas e a folga obrigatória quinzenal aos domingos para cada camareira. A folga aos domingos quinzenal deve ser distribuida de forma que metade das camareiras folguem num domingo e outra metade no outro (se o numero de camareiras for impar, metade do numero de camareiras menos uma folga num domingo e o restante no outro). Toda camareira nova que entra folga no domingo que estiver com menos camareiras folgando ou se o número for igual nos dois domingos, começará a folgar no segundo domingo seguinte. Considere que no domingo do dia 15/11/26 folgaram Viviane e Regiane, e, no domingo do dia 22/11/26, folgaram Josivete, Neiva e Karolina. Não há atualmente camareira que tem folga fixa no domingo, porém se for cadastrada uma com folga fixa no domingo então ela está fora da folga obrigatória quinzenal aos domingos. O sistema guarda o registro de todas a escala de trabalho desde o primeiro dia, não apenas das quatro semanas que são mostradas nas telas, de modo que devemos ter uma tabela no menu Histórico que se possa consultar a escala de trabalho do período selecionado. Cada edição efetuada pelo admin ou gerente operacional deve alterar automaticamente os cálculos de rodízio das camareiras a partir da edição, não alterando o passado.

Regra importante: os cinco tipos de serviço estão listados na ordem de preferência, ou seja, eles devem ser cadastrados com números de 1 em diante de modo que o de número 1 é o mais importante. Assim, nos dias em que houver menos camareiras do que serviços, elas devem ser alocadas na ordem de preferência dos serviços, ou seja, por exemplo, com essa lista de tipos de serviço iniciais, o primeiro a ser preenchido é o serviço Suites, o segundo será o Cozinha, o terceiro café da manhã (com horário de chegada as 7horas) e assim por diante. Por exemplo, no caso inicial que temos a lista inicial de Camareiras com seis camareiras, então nos dias de terça-feira a sexta-feira teremos apenas 4 camareiras por dia (duas folgando por dia), de modo que teremos apenas os quatro primeiros tipos de serviços nesses dias e no domingo e segunda-feiras, nesse caso inicial, teremos apenas três camareiras e portanto apenas os três primeiros tipos de serviços nesses dias.

## Substituição nas folgas fixas e obrigatória quinzenal aos domingos

Considere que quando uma camareira que foi designada para um tipo de serviço na semana tiver que gozar seus dois dias de folga fixa e quinzenalmente a folga dos domingos, uma camareira deverá substituí-la nesses dias, porém, em primeiro lugar, somente os quatro primeiros tipos de serviço exigem essa substituição, ou seja, esses serviços não podem ficar sem camareira designada de terça-feira a sábado (de domingo a segunda-feira apenas os três primeiros tipos de serviço exigem essa substituição, ou seja, esses serviços não podem ficar sem camareira designada nesses dois dias). o trabalho da camareira substituta não é contado para fins de rodízio semanal da alocação dos trabalhos entre as camareiras e, além disso, caso haja mais de uma camareira para substituir então a regra de desempate é aquela em que a camareira que substitui a camareira de folga não pode, nem na semana anterior nem na semana seguinte, ter sido designada para o mesmo tipo de serviço da folguista que irá substituir.

Exemplo: Camareira X foi designada para o serviço Suites em determinada semana, nos dois dias de folga fixa, temos as demais camareiras que podem a substituir no dia de sua folga, assim a camareira Y que foi designada naquela semana para o serviço de , porém somente as camareiras designadas para os serviços que não sejam os três primeiros é que podem substituir a camareira designada para os três primeiros tipos de serviço.

## Início da nova forma de cálculo e a escala até essa data

A nova jornada de trabalho semanal 5x2 (cinco dias de trabalho por dois de descanso) será obrigatória a partir do dia 16/12/26, logo a escala de trabalho calculada pelas regras anteriores somente se inciará a partir de 16/12/26. Até 15/12/26, a escala será a seguinte:

- de 07/12 a 15/12: Viviane - Suites (chegada 9:00, saída 17:20); Josivete - Cozinha... (chegada 7:00, saída 15:20); Karolina - Ajuda na cozinha... (chegada 7:00, saída 15:20); Regiane - Lavanderia (chegada 8:00, saída 16:20); Neiva e Geovana Ajuda Geral (chegada 8:00, saída 16:20).
- de 30/11 a 06/12: Josivete - Suites (chegada 9:00, saída 17:20); Karolina - Cozinha... (chegada 7:00, saída 15:20); Regiane - Ajuda na cozinha... (chegada 7:00, saída 15:20); Neiva - Lavanderia (chegada 8:00, saída 16:20); Viviane e Geovana Ajuda Geral (chegada 8:00, saída 16:20).
- de 23/11 a 29/11: Karolina - Suites; Neiva - Cozinha...; Josivete - Ajuda na cozinha...; Viviane - Lavanderia; Regiane - ajuda geral.
- de 16/11 a 22/11: Regiane - Suites; Viviane - Cozinha...; Neiva - Ajuda na cozinha...; Karolina - Lavanderia; Josivete - ajuda geral.
- de 09/11 a 15/11: Neiva - Suites; Regiane - Cozinha...; Viviane - Ajuda na cozinha...; Josivete - Lavanderia; Karolina - ajuda geral.

As escalas acima também devem servir para orientar o rodízio das camareiras a partir do dia 16/12/26 que já devem ser elaborados com base nas novas regras da jornada 5x2.

## Instruções finais

Salve este texto, na raiz do projeto, em formato markdown, com nome PRD_EscaladeTrabalho.md. Primeiramente, sem implementar nada ainda, faça uma análise das regras acima postas a luz do que dispõe a nova escala de trabalho 5x2 da legislação brasileira, bem como das demais regras do trabalho aplicáveis para camareiras no Brasil, e após essa análise, faça também uma análise e sugira se haveria alguma forma de melhorar as regras acima, respeitando a legislação do trabalho obviamente e as regras do trabalho, de modo que pudessemos implementar melhor esse rodízio de camareiras e sua alocação nos diversos tipos de serviços, com o objetivo de aumentar o número de camareiras disponível para trabalhar a cada dia (especialmente ão houver forma mais eficiente, apenas diga que não há. Após me apresentar a análise e sugestões, aguarde a minha decisão para prosseguir.

---

## Decisões (a preencher depois da análise)

Decididas em 29/11/2026, depois da análise:

1. **Folga do domingo dentro do 5x2**: a folga quinzenal do domingo passa a ser UMA das duas folgas da semana (não uma terceira).
   Semana com domingo de folga: domingo + 1 dia fixo; semana sem domingo: os 2 dias fixos. Todas trabalham sempre 5 dias.
2. **Folgas fixas reequilibradas** com base nos dados da Stays: proposta a apresentar antes de implementar (ver conversa).
   Sugestão do proprietário: dias com 5 camareiras = quinta, sexta e sábado; a quinta vira segunda-feira quando a segunda é
   feriado; no Carnaval, quinta e sexta da véspera com 4 e segunda e terça de Carnaval com 5.
3. **5ª camareira**: fica fixa em "Ajuda geral"; o gerente decide no dia para onde ela vai.
4. **Jornada (regra de transição da lei)**: de 16/12/2026 a 15/12/2027, 42 h/semana (8h24 por dia); a partir de 16/12/2027,
   40 h/semana (8h por dia). Sempre com 1 hora de almoço.
5. **Horários**: a saída de cada serviço = chegada + 8h24 + 1h de almoço (até 15/12/2027) e chegada + 8h + 1h a partir de
   16/12/2027. Café da manhã a partir de 16/12/2026: 7:30 às 10:00; Cozinha e Ajuda na cozinha chegam 6:30 (1 hora antes).
6. **Geovana** entra no grupo do domingo de 15/11/2026. Grupos: A = Viviane, Regiane, Geovana (domingos 29/11, 13/12,
   27/12...); B = Josivete, Neiva, Karolina (domingos 06/12, 20/12...).
7. **Semana do rodízio**: segunda a domingo. A primeira semana das regras novas é menor: 16/12 a 20/12/2026.
8. **Desempate final na substituição**: a camareira com menos substituições no mês.
9. **Escala até 15/12/2026**: o sistema já mostra desde já as semanas de 30/11 a 06/12 e de 07/12 a 15/12 (semana maior,
   artificialmente), pela regra antiga, conforme a seção "Início da nova forma de cálculo".

## Implementação (29/11/2026)

- **Banco** (migração `132` / `supabase/producao/60-escala-de-trabalho.sql`): `work_service_types` (ordem de preferência,
  horário de chegada), `work_staff` (folgas fixas `off_kept`/`off_other`, 0 = segunda … 6 = domingo; `sunday_group` A/B),
  `work_weeks` (semanas; regime `antigo` até 15/12/2026, `5x2` depois), `work_week_assignments` (serviço da semana, conta
  para o rodízio) e `work_days` (dia a dia: trabalho/folga, serviço, substituição, horários). `locked` = editado à mão.
  A migração já cadastra os 5 serviços, as 6 camareiras com as folgas da Opção B e as 5 semanas da regra antiga.
- **Regras puras** (`src/lib/work-schedule/rules.ts`, testadas): semanas (16–20/12/2026 e depois segunda a domingo), grupos
  do domingo (A folga em 15/11/2026 e a cada 14 dias), folgas da semana com o domingo no lugar da 2ª folga, ajuste do
  Carnaval (5 na seg/ter/qua de Cinzas, 4 na qui/sex/sáb, sem passar de 6 dias seguidos), rodízio semanal com regras
  rígidas (não repetir antes da volta; não repetir na semana seguinte; a Ajuda geral, quando recebe mais de uma, é a única
  que pode repetir na volta) e verificação de 4 semanas à frente, e a escala do dia com substituições e desempates.
- **Gerador** (`src/lib/work-schedule/generate.ts`, `regenerateWorkSchedule`): grava até o fim da 4ª semana exibida, nunca
  muda dias anteriores a hoje, não troca o serviço de uma semana já começada, respeita `locked` (a não ser com `force`).
  Roda no cron diário, na Sincronização (Parcial = preserva; Total = `force`), após toda edição e ao abrir a tela se faltar
  semana.
- **Telas**: `/operacional/escala` (admin e gerente; cards de camareiras e serviços, avisos, escala editável),
  `/escala` (camareira, só leitura, último item do menu) e um card no Histórico.
- **Pontos a observar**: a passagem de 15/12 para 16/12/2026 não é conferida contra a regra antiga (as folgas da 6x1 não
  estão cadastradas); feriados aparecem marcados na escala, mas pagamento/compensação de feriado não é calculado.

## Ajuste de 29/11/2026: folgas da regra antiga

- Folga fixa semanal na regra antiga (6x1, até 15/12/2026): Josivete segunda, Viviane terça, Regiane quarta, Neiva
  quinta, Karolina sexta, Geovana sábado (efetiva a partir de 30/11/2026). Na semana em que o grupo dela folga no domingo,
  ela folga no dia fixo **e** no domingo (decisão do proprietário).
- As semanas da regra antiga também passam a ter escala dia a dia (`work_days`), com as **mesmas regras de substituição**
  da jornada nova e os horários da regra antiga (Suítes 9:00–17:20, Cozinha e Ajuda na cozinha 7:00–15:20, Lavanderia e
  Ajuda geral 8:00–16:20; semanas antes de 30/11 sem horário cadastrado). Isso permite conferir a passagem de 15/12 para
  16/12 (nenhum aviso de mais de 6 dias seguidos).
- Migração `133` / `supabase/producao/61-escala-folga-regra-antiga.sql`: coluna `work_staff.legacy_off` e início da
  Geovana em 30/11/2026.
- Correção feita junto: quem é da Ajuda geral cobre primeiro as folgas dos serviços mais importantes e só depois fica na
  Ajuda geral (antes, com duas na Ajuda geral, as Suítes podiam ficar sem ninguém).
