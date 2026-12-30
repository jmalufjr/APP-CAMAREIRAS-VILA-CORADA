import { PageHeader } from "@/components/shared/page-header";
import { Accordion, AccordionItem, AccordionTrigger, AccordionPanel } from "@/components/ui/accordion";

function P({ children }: { children: React.ReactNode }) {
  return <p className="text-sm leading-relaxed">{children}</p>;
}

function List({ items }: { items: React.ReactNode[] }) {
  return (
    <ul className="list-disc pl-5 space-y-1.5 text-sm leading-relaxed">
      {items.map((item, i) => (
        <li key={i}>{item}</li>
      ))}
    </ul>
  );
}

function SubHeading({ children }: { children: React.ReactNode }) {
  return <p className="text-sm font-semibold pt-1">{children}</p>;
}

export default function QuestoesRespostasPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Questões e Respostas"
        subtitle="Um guia rápido de como o sistema funciona, pensado para quem vai administrar o dia a dia do aplicativo."
      />

      <p className="text-sm text-muted-foreground max-w-3xl">
        Esta página explica, em linguagem simples, as principais partes do aplicativo: o que funciona
        sozinho, o que você pode e deve editar, e o que fazer quando alguma informação não estiver
        correta. Não é preciso entender nada de tecnologia para acompanhar — só o funcionamento das
        telas que você já usa no dia a dia.
      </p>

      <Accordion className="space-y-3 max-w-3xl">
        {/* 1. Stays */}
        <AccordionItem value="stays">
          <AccordionTrigger>
            <span className="font-heading text-base">
              1. Como funciona a sincronização com a Stays?
            </span>
          </AccordionTrigger>
          <AccordionPanel>
            <div className="space-y-3">
              <P>
                A Stays é o sistema onde ficam registradas todas as reservas da pousada — quem chega,
                quem sai, quantas noites, quantos hóspedes por suíte. Para não obrigar ninguém a digitar
                essas informações duas vezes, o aplicativo busca esses dados direto da Stays e já deixa
                três telas preenchidas sozinhas: <strong>Planejamento diário</strong>,{" "}
                <strong>Chegadas &amp; saídas</strong> e <strong>Mesas do café</strong>.
              </P>

              <SubHeading>Sincronização automática, todo dia</SubHeading>
              <P>
                Isso acontece sozinho, uma vez por dia, bem cedo de manhã (antes do início do
                expediente) — você não precisa fazer nada. Ela sempre atualiza as informações de{" "}
                <strong>hoje</strong> e de <strong>amanhã</strong> nas três telas ao mesmo tempo.
              </P>

              <SubHeading>O botão “Sincronização Stays Total”</SubHeading>
              <P>
                No menu principal <strong>“Sincronização”</strong> existe um botão manual
                que sincroniza as três telas de uma vez, para os casos em que você não quer esperar a
                próxima atualização automática ou precisa corrigir algo agora (até a Parte 34 esse botão
                existia separado em cada uma das três telas — foi unificado aqui porque sempre teve
                exatamente o mesmo efeito nos três lugares). Ele tem um comportamento importante:{" "}
                <strong>ignora qualquer edição manual que você já tenha feito</strong> e substitui pelo
                que a Stays informa naquele momento. Por isso, ao clicar, o sistema pede uma confirmação
                antes de prosseguir. Este botão é <strong>só do administrador</strong>: o gerente operacional vê apenas o
                botão “Parcial”, descrito logo abaixo.
              </P>
              <P>
                <strong>Exemplo:</strong> você percebeu que uma suíte estava marcada errado no
                Planejamento e corrigiu manualmente para “Troca”. Se depois alguém clicar em
                “Sincronização Stays Total”, essa correção pode ser desfeita e a suíte volta a mostrar o
                que a Stays calcula — use esse botão só quando quiser mesmo descartar edições feitas e
                confiar 100% no que está registrado na Stays.
              </P>

              <SubHeading>O botão “Sincronização Stays Parcial”</SubHeading>
              <P>
                Ao lado do botão total existe um segundo botão, mais seguro pro dia a dia: ele também
                roda a sincronização com a Stays na hora, sem esperar a próxima atualização automática
                da manhã seguinte — mas, ao contrário do total, nunca apaga nada que você já editou
                manualmente hoje ou amanhã, só preenche o que ainda está do jeito que a Stays sugere.
                Use esse quando quiser só adiantar a atualização do dia (por exemplo, depois de uma
                reserva nova de última hora), sem correr o risco de perder uma correção sua.
              </P>

              <SubHeading>O que acontece quando você edita um campo manualmente</SubHeading>
              <P>
                Fora do botão de forçar, sempre que você edita à mão um dos campos que normalmente vêm
                da Stays, essa edição fica protegida: nem a sincronização automática do dia seguinte de
                manhã, nem uma nova consulta à Stays vão sobrescrever o que você escolheu, até o fim
                daquele dia específico. No dia seguinte a esse, a sincronização automática volta a
                funcionar normalmente para as datas futuras.
              </P>
              <P>
                <strong>Exemplo:</strong> a Stays indicaria “Arrumação” para a Suíte 4 amanhã, mas você
                sabe que o hóspede pediu para não ser incomodado e muda manualmente para “Sem
                trabalho”. Essa escolha fica valendo o dia todo — a sincronização automática não vai
                recriar a tarefa “Arrumação” ali, mesmo que a reserva na Stays continue exatamente
                igual.
              </P>

              <SubHeading>Todos os campos que vêm da Stays e podem ser editados por você</SubHeading>
              <List
                items={[
                  <>
                    <strong>Planejamento diário</strong>: o tipo de trabalho de cada suíte no dia
                    (Arrumação, Troca, Saída com Chegada, Somente Saída, Somente Chegada, ou “Sem
                    trabalho”).
                  </>,
                  <>
                    <strong>Chegadas</strong>: nome do hóspede, quantidade de noites da reserva e
                    quantidade de hóspedes na suíte.
                  </>,
                  <>
                    <strong>Saídas</strong>: qual suíte tem saída prevista naquele dia.
                  </>,
                  <>
                    <strong>Mesas do café</strong>: em qual mesa cada suíte ocupada vai sentar. Clique em
                    qualquer mesa no desenho pra escolher outra suíte pra ela, a qualquer momento — a
                    quantidade de hóspedes de cada suíte vem sempre da Stays, você nunca digita esse
                    número.
                  </>,
                ]}
              />
              <P>
                Alguns campos, ao contrário, <strong>nunca</strong> vêm da Stays e são sempre de
                preenchimento manual seu, sem risco de serem sobrescritos por nenhuma sincronização:
                horário previsto e observações (em Chegadas &amp; saídas), a observação do dia e a
                observação de cada mesa individual (em Mesas do café). Já o “Total de mesas”, as
                contagens por tamanho de mesa (quantas mesas têm 1, 2 ou 3 hóspedes, e quantos
                hóspedes há na Mesa 07) e a quantidade de suítes que conta para a comissão do dia não
                são editáveis nem sincronizados separadamente — eles são calculados automaticamente, na
                hora, a partir de quem está ocupando cada suíte e de quem já está sentado em cada mesa
                (ver pergunta 4).
              </P>
            </div>
          </AccordionPanel>
        </AccordionItem>

        {/* 2. Planejamento diário */}
        <AccordionItem value="planejamento">
          <AccordionTrigger>
            <span className="font-heading text-base">
              2. Como o app decide o que cada camareira vai fazer no dia?
            </span>
          </AccordionTrigger>
          <AccordionPanel>
            <div className="space-y-3">
              <P>
                Todo dia, cada suíte ocupada recebe um tipo de trabalho, decidido a partir das reservas
                da Stays (ver pergunta 1):
              </P>
              <List
                items={[
                  <>
                    <strong>Arrumação</strong>: o hóspede vai ficar mais noites e ainda não é dia de
                    trocar a roupa de cama.
                  </>,
                  <>
                    <strong>Troca</strong>: mesma situação, mas já é o dia de trocar a roupa de cama e
                    banho (isso segue uma regra de a cada 3 noites, com pequenos ajustes conforme o
                    total de noites da reserva).
                  </>,
                  <>
                    <strong>Saída com Chegada</strong>: um hóspede sai e outro chega na mesma suíte, no
                    mesmo dia.
                  </>,
                  <>
                    <strong>Somente Saída</strong>: o hóspede sai e ninguém mais chega naquele dia.
                  </>,
                  <>
                    <strong>Somente Chegada</strong>: chega um hóspede novo, sem ninguém saindo antes.
                  </>,
                ]}
              />
              <P>
                Você pode mudar o tipo de trabalho de qualquer suíte a qualquer momento, num seletor na
                própria tela — inclusive escolher “Sem trabalho” se não houver nada a fazer ali. A
                camareira, pelo próprio celular, escolhe uma das suítes disponíveis pra trabalhar (você
                não precisa atribuir manualmente quem faz o quê). Ao escolher, a suíte vai para “Minhas suítes”, onde
                ela decide: <strong>Começar</strong> (abre o checklist; o horário de início é o do primeiro clique),{" "}
                <strong>Cancelar escolha</strong> (a suíte volta para a caixa de escolha de todas e o horário de início é
                apagado) ou <strong>Hóspede não quis o serviço</strong> (só arrumação e troca): o sistema pergunta se <strong>haverá reposição de frigobar</strong>. Sem reposição, no Planejamento diário a suíte passa a “Sem trabalho” e no Resumo executivo aparece como “Hóspede não quis o serviço e não houve reposição de frigobar”. Com reposição, abre a tela do serviço sem checklist (só frigobar, ocorrências e observações) e termina como “Não realizado a pedido, com reposição de frigobar”: aparece nos serviços dos últimos 30 dias e conta como serviço feito na comissão, mas nunca como troca de roupa feita (a troca continua devida no dia seguinte). Dentro do
                checklist ela marca os itens, registra o consumo de frigobar do dia, anota problemas encontrados (ver
                pergunta 6) e observações. <strong>Nada disso é gravado até ela tocar em “Serviço na suíte finalizado”</strong>
                (voltar de tela não grava nada); se faltar algum item do checklist, o sistema avisa e não deixa finalizar. Ao
                finalizar, o serviço é concluído direto — a revisão é dispensada por padrão. Se você (ou o gerente
                operacional) habilitou a revisão daquela suíte no Planejamento diário, ele NÃO fica concluído: fica
                “pendente de revisão”. Você acompanha
                tudo isso em tempo real na tela de Planejamento.
              </P>
              <P>
                <strong>Como o horário do serviço é registrado:</strong> o <strong>início</strong> é o momento em que a
                camareira toca em <strong>Começar</strong> pela primeira vez. Escolher a suíte não conta como início (a hora da
                escolha só aparece, no Resumo executivo, enquanto ela ainda não tocou em Começar). Se o celular sair da tela do
                checklist, ela fechar o navegador ou voltar a “Minhas suítes”, o botão passa a se chamar{" "}
                <strong>Continuar</strong>: ele só reabre o checklist e <strong>não muda o horário de início</strong> (nem
                apertar várias vezes, nem só abrir a tela). O <strong>término</strong> é o momento em que ela toca em
                “Serviço na suíte finalizado”, e a <strong>duração</strong> é a diferença entre os dois. Não há pausa: se
                ela começar e ficar parada (por exemplo, no almoço), esse tempo entra na duração. Se ela cancelar a escolha, o
                horário de início é apagado e um novo Começar, por ela ou por outra camareira, recomeça a contagem. Esses horários
                aparecem em “Serviços nas suítes”, no detalhe de cada serviço e no Histórico (duração média por camareira).
              </P>
              <P>
                <strong>Revisão por outra camareira:</strong> uma camareira diferente (nunca a mesma que
                executou) escolhe o serviço na seção “Aguardando revisão”, confere item por item marcando
                “Completo” ou “Incompleto” (inclusive o frigobar), pode registrar ocorrências de manutenção
                e observações, e encerra a revisão. Se tudo estiver completo, o serviço é concluído. Se
                algum item estiver incompleto, ele volta para a camareira que executou como “serviço de
                correção”: ela aperta “Iniciar correção”, vê só os itens incompletos, marca cada um como
                corrigido e finaliza — aí sim o serviço é concluído. A revisora e a executora veem a mesma tela do serviço (checklist, observações, ocorrências e o consumo de frigobar DO DIA que a executora lançou — nunca o total da conta). Na correção, a executora troca o número do dia pelo valor certo; a conta do hóspede é ajustada pela diferença só ao finalizar a correção (se a conta já estiver fechada ou paga, o consumo não é alterado e aparece um aviso — o ajuste fica com você). Os horários de início, término e duração da revisão e da
                correção aparecem na tabela “Serviços dos últimos 30 dias” e no Histórico.
              </P>
              <P>
                <strong>Habilitar e dispensar a revisão:</strong> no Planejamento diário, a coluna “Revisão” tem uma
                chave por suíte (desligada por padrão, até a suíte ser liberada). Se uma revisão já estiver pendente e
                não houver outra camareira disponível, você (ou o gerente operacional) pode dispensá-la no card
                “Serviços pendentes de revisão” do próprio Planejamento diário: o serviço passa direto a concluído, sem revisora, e não conta serviço de
                revisão para ninguém na comissão. Na comissão, cada revisão concluída vale um serviço
                para a revisora, e o serviço só conta quando o ciclo inteiro termina. Uma suíte de
                “Somente Saída” pendente de revisão ou de correção aparece como suja em “Suítes vagas e
                limpas” até ficar totalmente concluída.
              </P>
              <P>
                Se a camareira escolher a suíte errada ou mudar de ideia antes de terminar, ela também
                pode cancelar a própria escolha a qualquer momento: o serviço volta pra lista de
                disponíveis pra qualquer uma escolher de novo, e tudo que já tinha sido preenchido
                naquela tentativa (itens marcados, ocorrências, observação) é apagado.
              </P>
              <SubHeading>Limpeza adicional (a cada duas semanas, por suíte)</SubHeading>
              <P>
                A cada duas semanas, cada suíte recebe uma <strong>limpeza adicional</strong>:
                quatro itens extras (filtro do ar condicionado, topo do armário, base da cama e espelho da cama)
                acrescentados ao checklist de uma <strong>troca</strong> ou de uma <strong>somente saída</strong>
                (a <strong>saída com chegada</strong> não recebe mais, desde 30/11/2026; até 29/11/2026 eram uma vez por semana
                e a saída com chegada também recebia). No Planejamento Diário aparece uma etiqueta “+ Limpeza adicional”
                e, nas telas da camareira, o nome fica, por exemplo, “Troca com Limpeza adicional”.
              </P>
              <P>
                O sistema escolhe sozinho, a cada sincronização com a Stays, quais suítes recebem. Desde 11/11/2026 o limite
                de cada dia depende de quantas suítes têm serviço nele: até 5 suítes, no máximo 3 limpezas adicionais; de
                6 a 9 suítes, no máximo 2; com mais de 9 suítes, nenhuma — e nunca mais de 3 num mesmo dia. Nenhuma suíte
                recebe outra limpeza adicional antes de 14 dias da anterior (conta também para a frente, se já houver uma
                marcada), e quem ficou sem nas duas semanas anteriores passa na frente. A ordem de prioridade
                dos dias é segunda, terça, quarta, quinta, sexta, domingo e, por último, sábado; se a semana começar com
                feriados seguidos (só a segunda; segunda e terça; segunda a quarta…), esses dias passam a valer como o
                domingo e a ordem normal recomeça no primeiro dia seguinte; o Carnaval (segunda a quarta) sempre conta
                assim. Entre as suítes do
                dia, a preferência é somente saída, depois troca. Serviços
                já escolhidos ou iniciados nunca são alterados. Nos serviços ainda não escolhidos e que você não editou à
                mão, a sincronização também retira a marca que deixou de valer pela regra nova (por exemplo, uma saída com
                chegada marcada antes de 30/11/2026, ou uma suíte que ficaria a menos de 14 dias da anterior) e escolhe
                outra suíte no lugar. Você ainda pode incluir ou tirar a limpeza adicional de uma suíte à mão no
                Planejamento Diário (inclusive em saída com chegada); a marca manual é respeitada.
              </P>
              <P>
                Esse serviço é feito por <strong>duas camareiras</strong>. A primeira escolhe como sempre e é a única que
                vê e preenche o checklist; a segunda escolhe depois, na seção “Limpeza adicional — falta a 2ª camareira”.
                O serviço só pode começar quando a segunda escolher; o horário de início é o do Começar da primeira camareira (a da escolha da segunda não conta). Ele conta
                para as duas (comissão, histórico, registro de serviços), e nenhuma das duas pode ser a revisora. Os
                quatro itens extras são editados em “Listas operacionais → Check lists de serviços nas suítes → Limpeza
                adicional (itens extras)”, pelo admin e pelo gerente operacional.
              </P>
            </div>
          </AccordionPanel>
        </AccordionItem>

        {/* 3. Chegadas & saídas */}
        <AccordionItem value="chegadas-saidas">
          <AccordionTrigger>
            <span className="font-heading text-base">3. Para que serve a tela “Chegadas &amp; saídas”?</span>
          </AccordionTrigger>
          <AccordionPanel>
            <div className="space-y-3">
              <P>
                É onde você vê, de um jeito organizado, quem chega e quem sai em cada dia — nome do
                hóspede, noites, quantidade de hóspedes e horário previsto de chegada. As camareiras
                também têm acesso a essa mesma informação (só para consulta, sem poder editar), útil
                para se planejarem no dia. Por padrão a tela abre mostrando “Hoje”; use o botão
                “Amanhã” para adiantar o que vem pela frente.
              </P>
              <P>
                Além dos campos que já vêm prontos da Stays (pergunta 1), você pode cadastrar uma
                chegada ou saída manualmente do zero — útil para uma reserva feita por telefone ou
                fora da Stays, por exemplo — e sempre pode preencher o horário previsto e escrever
                observações (um pedido especial do hóspede, por exemplo).
              </P>
            </div>
          </AccordionPanel>
        </AccordionItem>

        {/* 4. Mesas do café */}
        <AccordionItem value="mesas">
          <AccordionTrigger>
            <span className="font-heading text-base">4. Como funciona o layout de mesas do café da manhã?</span>
          </AccordionTrigger>
          <AccordionPanel>
            <div className="space-y-3">
              <P>
                A tela mostra um desenho do salão com todas as mesas na posição real, e cada mesa
                ocupada recebe a cor de destaque do tema (bem diferente da cor discreta das mesas
                vagas) — dá pra ver de relance quais já têm hóspedes marcados, sem precisar ler mesa
                por mesa. Dentro de cada mesa aparece o nome da suíte alocada ali e quantos hóspedes
                vêm dessa suíte. Só a Mesa 07 pode reunir mais de uma suíte ao mesmo tempo — todas as
                outras mesas ficam reservadas inteiras pra uma única suíte, exceto no caso raro de não
                sobrar lugar em nenhuma delas.
              </P>
              <P>
                Cada mesa tem um <strong>tamanho</strong> (pequeno, médio ou grande, cada um 50% maior que o anterior), escolhido
                ao criar a mesa em Listas operacionais, Layout &amp; mesas, ao lado da quantidade de hóspedes. Nas mesas já criadas,
                o lápis do card permite mudar a quantidade de hóspedes e o tamanho; o desenho se ajusta na hora. As mesas redondas e
                quadradas começam pequenas e a retangular (Mesa 7), grande.
              </P>
              <P>
                Igual às outras telas com Hoje/Amanhã, essa aqui também abre sempre em “Hoje” — use o
                botão “Amanhã” pra organizar o café do dia seguinte com antecedência. Clique em
                qualquer mesa do desenho pra abrir uma janela com as suítes alocadas ali: adicione,
                remova, ou escolha uma suíte que já está em outra mesa (ela é movida automaticamente
                pra essa, sem duplicar — só a mesa de destino fica marcada como editada por você). É
                nessa mesma janela que fica a observação de cada mesa individual. A observação do dia
                (visível para as camareiras, útil para avisos como “evento especial hoje”) fica um
                pouco acima, fora da janela.
              </P>
              <P>
                A quantidade de suítes elegíveis para o café da manhã naquele dia (toda suíte ocupada
                nesse dia conta, esteja ela alocada numa mesa específica ou não) alimenta a comissão de
                serviços nas suítes e no café — o campo “Valor da comissão por café servido” e a
                repartição entre as camareiras ficam na tela “Comissões das camareiras” (ver pergunta 11).
              </P>
            </div>
          </AccordionPanel>
        </AccordionItem>

        {/* 5. Bar e frigobar */}
        <AccordionItem value="bar-frigobar">
          <AccordionTrigger>
            <span className="font-heading text-base">
              5. Como funciona o consumo de frigobar e do bar da piscina?
            </span>
          </AccordionTrigger>
          <AccordionPanel>
            <div className="space-y-3">
              <P>
                Cada suíte tem uma “conta corrente” única, somando frigobar e bar da piscina juntos,
                que passa por quatro fases: aberta → fechada → reaberta (se precisar corrigir algo) →
                paga. <strong>Cada hóspede tem a sua própria conta</strong>, identificada por suíte + hóspede
                + reserva na Stays (a referência da reserva não aparece nas telas; só o nome e as datas da
                estadia). Uma conta nunca passa de um hóspede para outro e não há limite de contas por suíte: a conta de quem já saiu
                e ainda não pagou continua existindo até ser fechada e paga. Em “Consumo total por suíte”, cada conta mostra duas tabelas: o frigobar por dia (coluna “Até 14/11” com o que veio antes do registro por dia, uma coluna por serviço e uma por lançamento adicional, em ordem cronológica; no admin, clicar na coluna de um serviço abre a tela daquele serviço) e o bar por comanda (clicar abre a página da comanda). O botão “Voltar” de todas as telas volta à página exatamente anterior. Cada coluna do frigobar tem um lápis para editar os números direto na tabela (conta aberta, reaberta ou fechada, nunca paga): o valor novo fica gravado na coluna (o total do item é sempre a soma das colunas, e o lançamento original do serviço nunca é apagado), a coluna ganha a marca “editado” (passe o mouse ou toque para ver quem editou, quando e o valor anterior) e a tela do serviço continua mostrando o “Lançamento original”. O “Lançar consumo adicional” só aparece com a conta fechada e não reabre a conta; o checklist do quarto continua não lançando frigobar em conta fechada. O PDF da conta é sempre gerado na hora, com os valores atuais. O selo “Conta fechada” só aparece enquanto ela estiver fechada. Aparecem três cards:
                hóspedes que ainda estão na pousada (inclusive quem sai e quem chega hoje), hóspedes que já saíram e ainda não
                pagaram, e contas pagas nos últimos 30 dias. O administrador tem as mesmas funções da camareira nessa tela (fechar, reabrir, pagar, isentar a taxa, criar conta avulsa) e pode editar e cancelar qualquer comanda; o gerente operacional também corrige comandas e frigobar (mas não lança pedido novo nem fecha ou recebe contas); a camareira só edita ou cancela as comandas que ela mesma lançou, e o sistema sempre pede uma confirmação antes. A edição fica de propósito dentro da janela da comanda (botão “Editar comanda”, que aparece ao clicar na comanda na lista ou na coluna dela na tabela), e não como um lápis na lista: para lançar um consumo novo, use sempre “Novo pedido”, nunca sobrescreva uma comanda antiga. Em “Comandas inativas” aparecem os últimos 30 dias, e o Histórico mostra as contas pagas e as comandas inativas do período consultado. Cada comanda guarda um <strong>histórico</strong> (lançamento, edições com o “antes e depois” e cancelamento, com quem e quando), visível ao abrir a comanda; comandas anteriores ao recurso não têm esse histórico. Só as contas do primeiro card aparecem como opção ao fazer um pedido
                de comanda. <strong>Conta paga nunca é reaberta nem recriada pelo sistema</strong>: se o hóspede pagou antes de a camareira conferir o frigobar, o consumo achado depois não pode ser lançado (o checklist avisa) e é perda. A única exceção é de uma conta marcada como paga por engano: o administrador pode usar “Reabrir conta (paga por engano)” no card de contas pagas (só para contas pagas a partir de 18/11/2026); ela volta como aberta, com todo o consumo, e o rodapé do card registra quem informou o pagamento, quando, e quem reabriu e quando. <strong>Cancelar uma conta</strong>: serve para limpar o card de hóspedes que já saíram. Só o administrador vê, em “Consumo total por suíte”, o botão “Cancelar a conta”, e só nas contas ainda não pagas (abertas ou fechadas) de hóspedes que já saíram da pousada (e nas contas avulsas depois do dia delas); conta de hóspede ainda hospedado não tem o botão. Ele pede a senha do administrador e depois o motivo: “Erro, hóspede não consumiu” (o consumo foi lançado por engano: os produtos voltam ao estoque e o consumo some das estatísticas) ou “Cortesia” (os produtos foram consumidos e não voltam; o consumo continua nos gráficos de mais consumidos e na divisão das bebidas entre bar e frigobar). Nos dois casos todas as comandas da conta ficam canceladas, o frigobar é zerado e nada dela entra como receita no Resultado mensal. A conta fica com a situação “cancelada” (não “paga”: não tem data nem forma de pagamento), sai das listas, não pode ser reaberta nem recebe consumo novo, e aparece no card “Contas canceladas” (e no Histórico) com o motivo, quem cancelou, quando e tudo o que havia nela. As contas pagas a partir de 18/11/2026 mostram no card de contas pagas as mesmas tabelas de consumo da conta fechada; as pagas antes dessa data continuam com a lista simples. Por isso, quando o hóspede fecha a conta antes do serviço, pergunte a ele se houve consumo e adote a resposta dele. Quem faz check-out não ganha mais conta nova no dia da saída: se o ex-hóspede quiser consumir no bar depois do check-out (no mesmo dia ou em outro), a camareira cria uma <strong>conta avulsa</strong> (botão “Adicionar conta avulsa”, com nome completo, telefone e data). Ela aparece como “Avulsa — Nome” no seletor de comanda, não tem frigobar, e segue o mesmo caminho das outras (fechar, ver PDF, QR code - PIX, reabrir conta e “A conta foi paga”); se continuar sem pagamento passa no dia seguinte para o segundo card. O bar dela entra normalmente no resultado, nos custos e na rentabilidade.
              </P>
              <P>
                O frigobar é lançado item a item, direto pela camareira, com botões de mais/menos (sem
                precisar digitar números). No serviço da suíte, a camareira registra só o
                <strong>consumo diferencial</strong>: o que foi consumido desde o último serviço. Os contadores começam
                sempre em zero (ela não vê o total acumulado da conta) e, quando ela finaliza o serviço, esse consumo é somado à
                conta de quem dormiu na suíte na noite anterior (nunca à de quem está chegando). Sem consumo, ela deixa
                “Houve consumo de frigobar?” desligado. Em “Somente Chegada” não há frigobar. Conta fechada não aceita frigobar
                pelo serviço (use “Lançar consumo adicional”, reabrindo a conta). Ao abrir um serviço concluído no Resumo
                executivo você vê exatamente o consumo de frigobar daquele dia. Com a conta ainda aberta, a camareira pode ligar “Lançar
                consumo adicional” se precisar somar mais alguma coisa antes de fechar (por exemplo, o
                consumo do último dia do hóspede); com a conta reaberta pra corrigir algo, a edição já
                fica sempre disponível e continua somando por padrão — só se ela escolher
                explicitamente “zerar e lançar tudo novamente” é que o consumo já lançado é apagado
                pra recomeçar do zero. Essa escolha nunca fica valendo no ciclo seguinte: toda vez que
                a conta é fechada e reaberta de novo, volta a somar por padrão.
              </P>
              <P>
                Já o bar da piscina funciona por <strong>comandas</strong> — cada pedido feito pela
                piscina vira uma comanda numerada sequencialmente pelo mês (reinicia em #1 a cada
                início de mês, contando pra pousada inteira, não mais separado por suíte), que pode ser
                editada ou cancelada enquanto a conta da suíte ainda estiver aberta. A “responsável” por
                uma comanda é sempre a camareira que a lançou originalmente, mesmo que outra precise
                editar alguma coisa nela depois. Fechar a conta, reabrir e marcar como paga são ações
                feitas pela própria camareira; você, como admin, acompanha tudo pronto pra conferência
                na tela “Consumo de Bar e Frigobar”, incluindo as comandas de cada suíte.
              </P>
              <P>
                Sobre o consumo do bar da piscina incide uma taxa de serviço de 10%, que funciona como
                comissão pra equipe: cada camareira recebe os 10% referentes às comandas que ela
                lançou (ver pergunta 11). Como essa taxa não é uma cobrança obrigatória por lei, se o
                hóspede não quiser pagá-la a camareira pode isentá-la ao fechar a conta — nesse caso o
                total da conta fica sem os 10%, e a comissão daquela conta específica também deixa de
                contar pra quem lançou as comandas dela (o que ela lançou em qualquer outra conta
                continua valendo normalmente).
              </P>
              <P>
                Ao ser paga, a conta gera automaticamente um recibo em PDF e tenta enviá-lo por e-mail
                para o endereço cadastrado em “Cadastrar e-mail de envio” (menu “Integração” — sem
                precisar mexer em nada técnico). Se o envio falhar por algum motivo,
                você vê um aviso na tela e pode reenviar manualmente. O hóspede pode pagar via PIX
                direto por uma tela que a camareira abre, mostrando um QR code fixo da pousada.
              </P>
            </div>
          </AccordionPanel>
        </AccordionItem>

        {/* 6. Ocorrências de manutenção corretiva */}
        <AccordionItem value="ocorrencias">
          <AccordionTrigger>
            <span className="font-heading text-base">
              6. O que acontece quando uma camareira encontra um problema de manutenção?
            </span>
          </AccordionTrigger>
          <AccordionPanel>
            <div className="space-y-3">
              <P>
                Enquanto faz o checklist de uma suíte, a camareira pode registrar uma ocorrência —
                escolhendo uma categoria (torneira pingando, ar-condicionado com defeito, mau cheiro
                etc.) e escrevendo uma descrição. Essa ocorrência nasce como “pendente” e fica visível
                pro funcionário de manutenção, que a “seleciona” (avisando que já está cuidando
                daquilo) e depois marca como “resolvida” quando termina.
              </P>
              <P>
                Você acompanha o status de tudo isso na tela “Ocorrências” (o que está pendente,
                selecionado ou já resolvido, e por quem) e tem um ranking das categorias mais
                frequentes — útil para identificar, por exemplo, se uma mesma suíte vive dando problema
                com o mesmo item.
              </P>
              <P>
                <strong>Aviso no celular (Telegram):</strong> quem trabalha na manutenção e o administrador recebem uma
                mensagem no Telegram sempre que uma ocorrência nova é registrada. Para ligar, instale o app Telegram, abra a
                tela de ocorrências, toque em “Ativar no Telegram” e, no Telegram, em “Iniciar” (há também um botão de aviso de
                teste). A mensagem repete a cada 5 minutos, com o som do Telegram, até você tocar em “Abrir no app” (que já vale como ciente) ou até a ocorrência ser selecionada. O som segue o modo do celular: no silencioso, ela não toca.
              </P>
              <P>
                <strong>Avaliação da Inteligência Artificial:</strong> no card de cada ocorrência, o funcionário de manutenção toca em “Avaliação da Inteligência Artificial” e vê o possível problema (em até 30 palavras), o procedimento sugerido, os materiais, as ferramentas e um link de busca de vídeos no YouTube. A IA analisa a descrição e as fotos enviadas pela camareira; é só uma sugestão, e o problema deve ser confirmado no local.
              </P>
            </div>
          </AccordionPanel>
        </AccordionItem>

        {/* 7. Manutenção preventiva */}
        <AccordionItem value="preventiva">
          <AccordionTrigger>
            <span className="font-heading text-base">7. Como funciona a Manutenção Preventiva?</span>
          </AccordionTrigger>
          <AccordionPanel>
            <div className="space-y-3">
              <P>
                É diferente da ocorrência corretiva da pergunta anterior: aqui não se espera um
                problema aparecer — são tarefas de manutenção recorrentes, organizadas por categoria
                (ex.: “Piscina”, “Ar-condicionado”, “Jardim”) e com uma frequência própria (a cada
                tantos dias/semanas). O funcionário de manutenção vê, toda semana, o que está pendente
                pra aquela categoria e marca como concluído (alguns itens registram só que foram
                feitos; outros pedem o nome de um técnico externo que executou o serviço).
              </P>
              <P>
                Você mesmo cadastra e edita essas categorias e itens na tela “Listas operacionais” (quantos dias
                entre uma manutenção e outra, a partir de quando cada uma começa a valer) e acompanha,
                pela tela “Manutenção Preventiva”, o que está em dia e o que está atrasado, semana a
                semana.
              </P>
            </div>
          </AccordionPanel>
        </AccordionItem>

        {/* 8. Usuários */}
        <AccordionItem value="usuarios">
          <AccordionTrigger>
            <span className="font-heading text-base">
              8. Como cadastro uma nova camareira ou funcionário de manutenção?
            </span>
          </AccordionTrigger>
          <AccordionPanel>
            <div className="space-y-3">
              <P>
                Na tela “Usuários” você cria o acesso de qualquer pessoa da equipe (camareira ou
                manutenção), escolhendo nome e uma senha inicial — a pessoa entra escolhendo o próprio
                nome numa lista, sem precisar digitar e-mail. Dali você também pode redefinir a senha
                de alguém que esqueceu, ou desativar o acesso de quem saiu da equipe, sem apagar o
                histórico do que essa pessoa já fez no sistema.
              </P>
              <P>
                Existe também o papel <strong>“Gerente operacional”</strong>. Ele enxerga o Resumo executivo
                (as duas abas, Operacional e Gerencial), o Módulo operacional
                (inclusive as Comissões das camareiras e as Listas operacionais, mas, dentro das Listas operacionais, sem
                “Ocorrências Manutenção” e “Manutenção Preventiva”), a Sincronização e, no Módulo gerencial, apenas três
                itens, <strong>só para consulta</strong>: o <strong>Resultado mensal</strong>, a{" "}
                <strong>Rentabilidade de Petiscos e Drinks</strong> e o <strong>Relatório de despesas</strong>. O gerente <strong>não lança compras nem despesas</strong>, não usa a
                Caixa de conferência, não importa a conversa do WhatsApp e não pode editar, mover nem aprovar nada: tudo isso
                é só do administrador. A divisão de trabalho é esta: o gerente manda as fotos das notas para o grupo do
                WhatsApp e exporta a conversa; o administrador importa o arquivo, confere e lança. O gerente também não vê o
                Inventário de ativo permanente nem as Listas gerenciais.
              </P>
              <P>
                O primeiro acesso de administrador (o seu) é o único que precisa ser criado direto no
                painel técnico do banco de dados, uma única vez — depois disso, toda a gestão do dia a
                dia é feita normalmente por essa tela.
              </P>
            </div>
          </AccordionPanel>
        </AccordionItem>

        {/* 9. Resumo executivo */}
        <AccordionItem value="dashboard">
          <AccordionTrigger>
            <span className="font-heading text-base">9. O que a tela “Resumo executivo” me mostra?</span>
          </AccordionTrigger>
          <AccordionPanel>
            <div className="space-y-3">
              <P>
                É a primeira tela que você vê ao entrar. Ela tem duas abas, como as abas de uma planilha:{" "}
                <strong>Operacional</strong> e <strong>Gerencial</strong>. Cada aba é um painel de uma tela só, pensado para o
                computador e também para o celular (no celular, é só rolar). Cada cartão é colorido e tem aparência de botão em relevo: ao clicar
                nele você vai para a tela que mostra mais detalhes daquela informação.
              </P>
              <List
                items={[
                  <>
                    <strong>Aba Operacional</strong>: as suítes de hoje (serviço e situação de cada uma);
                    as chegadas (suíte, primeiro nome do hóspede e horário previsto) e as saídas (suíte e primeiro nome) de
                    hoje; as mesas e os hóspedes do café de hoje e de amanhã; as suítes vagas, limpas e sujas; a
                    manutenção; as contas em aberto, as contas de quem já saiu e ainda está em aberto e as contas de quem
                    já saiu e está fechada, aguardando pagamento. Por fim, os 5 itens mais consumidos em
                    cada grupo (frigobar, petiscos, drinks e outras bebidas), somando o mês corrente e os meses anteriores
                    (até 12 meses, desde out/2026): para cada item, a barra do mês corrente em destaque (mesmo que ainda
                    esteja em zero, como no dia 1º) e, abaixo, uma barra por mês anterior, do mais recente ao mais antigo; e abaixo uma pizza com a participação dos 5 mais consumidos desde o início (somando
                    100% entre eles). O consumo de frigobar por mês vem do registro de lançamentos, que só existe desde nov/2026.
                    Logo depois de “Suítes vagas” ficam dois cards do <strong>índice de carga de trabalho das camareiras</strong>,
                    calculado a partir das reservas da Stays: cada serviço nas suítes vale um peso (saída com chegada 1,2;
                    somente saída 1; troca 0,75; arrumação 0,5; somente chegada 0,3) e cada hóspede no café vale 0,1. O card
                    diário mostra, para cada dia da semana, a média do mês corrente (com as reservas já feitas para os dias à
                    frente), a do mesmo mês do ano anterior e a dos 12 meses anteriores; o card mensal mostra a soma do índice de
                    cada mês, do corrente aos 12 anteriores. Os números são atualizados a cada sincronização.
                  </>,
                  <>
                    <strong>Aba Gerencial</strong> (administrador e gerente operacional): lucro gerencial, receita e despesas do
                    mês, diária média, ocupação e avaliação dos hóspedes (notas de 0 a 10, com a média geral do Booking e a
                    média de cada item que o Booking avalia e a média do Booking por suíte). Um gráfico com 12 meses para trás, o mês corrente (barra em
                    dourado) e 5 meses à frente: a barra larga é a receita de hospedagem, a barra estreita por cima é o
                    lucro gerencial (disponível desde nov/2026) e as linhas são a ocupação, o ADR e o RevPAR (padrão STR).
                    Depois, a receita e a despesa por centro (hospedagem e café da manhã juntos), uma vez para o mês
                    corrente e outra somando os últimos 12 meses (contando só a partir de nov/2026), e as maiores despesas
                    com o valor do mês corrente e a média mensal desde nov/2026.
                  </>,
                ]}
              />
              <P>
                As telas que ficavam em um menu aqui mudaram de lugar. No <strong>Módulo operacional</strong>:
                Calendário de reservas - Stays (primeiro item), Serviços nas suítes e Suítes vagas e limpas (logo depois
                do Planejamento diário). No <strong>Módulo gerencial</strong>, depois do Relatório de despesas:
                Indicadores, Ticket médio de canais de venda e Avaliações dos hóspedes. As telas “Consumo de frigobar” e
                “Consumo de bar” deixaram de existir: o consumo por item agora aparece no painel operacional. (As comissões
                ficam em “Comissões das camareiras”, no Módulo operacional, explicadas na pergunta 11; os botões de sincronização
                com a Stays ficam no menu “Sincronização”, pergunta 1.) As explicações abaixo de cada uma dessas telas continuam
                valendo:
              </P>
              <List
                items={[
                  <>
                    <strong>Serviços nas suítes</strong>: as suítes de hoje e de amanhã, e a lista dos
                    serviços concluídos nos últimos 7 dias — horário em que a camareira escolheu a
                    suíte, horário em que terminou e quanto tempo levou, útil pra acompanhar o ritmo da
                    equipe. Clicando num serviço, você abre o checklist inteiro que a camareira
                    preencheu (só pra consulta), incluindo o consumo de frigobar e bar e qualquer
                    ocorrência de manutenção daquele atendimento.
                  </>,
                  <>
                    <strong>Suítes vagas e limpas, disponíveis para alugar</strong>: duas listas, suítes
                    limpas e suítes sujas — explicado com detalhe na pergunta 10.
                  </>,
                  <>
                    <strong>Ticket médio de canais de venda</strong>: uma tabela, só para o admin, com os
                    próximos 6 meses. Cada suíte tem o seu bloco, com uma linha por canal: Booking, Airbnb,
                    Expedia, Decolar e Reservas diretas — os preços cadastrados na Stays variam
                    de suíte para suíte, então não há médias entre suítes. Cada mês tem 5 colunas:
                    diárias reservadas (cada noite conta no dia em que começa), preço médio cadastrado (o
                    preço de cada dia do mês na Stays com a correção do canal, dividido pelos dias do mês),
                    ticket médio cadastrado (o mesmo preço cadastrado, mas só nos dias das diárias
                    reservadas), ticket médio cobrado (o que os hóspedes realmente pagaram por diária,
                    dividindo as reservas dia a dia entre os meses, sem taxas) e a variação, que compara o
                    cobrado com o cadastrado nos mesmos dias — é o desconto ou ágio real de cada canal,
                    sem o efeito de fins de semana mais caros. A correção
                    de preço de cada canal (por exemplo 38% no Airbnb) é a mesma da Stays, em Dashboard de
                    Channel Managers, Configurações, Financeiro — como a Stays não a informa ao sistema, você
                    digita os percentuais na própria tela e atualiza se mudarem lá. Os dados são atualizados
                    todo dia sozinhos e também quando você usa os botões de sincronização com a Stays.
                  </>,
                  <>
                    <strong>Calendário de reservas - Stays</strong>: uma grade igual à do calendário da
                    Stays, com cada suíte numa linha e cada dia numa coluna. Cada reserva aparece como
                    uma barra colorida (começa à tarde do dia da entrada e termina de manhã no dia da
                    saída) com o nome do hóspede. A cor mostra a origem: azul escuro = Booking, verde =
                    Airbnb, verde claro = Decolar, azul claro = Expedia, amarelo = reserva direta (site
                    ou lançada à mão), vermelho escuro = bloqueio, laranja escuro = bloqueio de
                    manutenção e vermelho claro = outras origens. Ao lado do nome, um código mostra a
                    situação: (Pre) pré-reserva e (Con) contrato; reserva confirmada, bloqueio e
                    manutenção não levam código, e reservas canceladas não aparecem. Passando o mouse (ou
                    tocando, no celular) sobre uma barra abre um cartão com nome completo, origem,
                    situação e período. Você escolhe o período em “De” e “Até” e clica em Atualizar. É
                    só consulta: nada é alterado na Stays nem no app. O gerente operacional também vê
                    essa tela.
                  </>,
                  <>
                    <strong>Avaliações dos hóspedes</strong>: três telas com as avaliações que os hóspedes deixam nos
                    canais (Booking, Airbnb, Expedia e o formulário da própria Stays). Em “Avaliações: conteúdo e
                    resposta” você vê cada avaliação, com as notas por item e os comentários, e pode escrever uma resposta
                    (ela fica registrada só no aplicativo). “Médias” mostra as notas por suíte, por canal e por item.
                    “Assuntos citados pelos hóspedes” mostra os temas mais elogiados e mais criticados, lidos dos comentários
                    pela IA. Avaliações novas dos últimos 7 dias ganham uma marca. O gerente operacional também vê essas
                    telas.
                  </>,
                  <>
                    <strong>Indicadores</strong>: ocupação, diária média e as demais medidas de desempenho da hospedagem —
                    explicado com detalhe na pergunta 16 (só para o administrador).
                  </>,
                ]}
              />
            </div>
          </AccordionPanel>
        </AccordionItem>

        {/* 10. Suítes disponíveis para alugar */}
        <AccordionItem value="suites-disponiveis">
          <AccordionTrigger>
            <span className="font-heading text-base">
              10. Como o sistema decide quais suítes estão disponíveis pra alugar, e se estão limpas
              ou sujas?
            </span>
          </AccordionTrigger>
          <AccordionPanel>
            <div className="space-y-3">
              <P>
                Essa tela (Módulo operacional, “Suítes vagas e limpas, disponíveis para alugar”)
                mostra duas listas — <strong>suítes limpas</strong> e <strong>suítes sujas</strong> —
                com todas as suítes que não têm hóspede previsto pra ficar hospedado hoje à noite. É
                sempre calculada na hora, sem nenhum horário de corte: se uma suíte “disponível” receber
                uma reserva nova a qualquer momento do dia, ela sai das duas listas imediatamente — de
                propósito, pra nunca correr o risco de mostrar uma suíte como “disponível” quando na
                verdade já tem hóspede chegando.
              </P>
              <SubHeading>Suíte com serviço previsto hoje</SubHeading>
              <List
                items={[
                  <>
                    <strong>Troca, Arrumação, Saída com Chegada ou Somente Chegada</strong>: a suíte
                    nunca aparece em nenhuma das duas listas — qualquer um desses quatro tipos de
                    serviço pressupõe que vai ter hóspede na suíte essa noite, então ela está ocupada.
                  </>,
                  <>
                    <strong>Somente Saída</strong>: a suíte é considerada disponível — entra em
                    “limpas” se esse serviço de saída já estiver concluído, ou em “sujas” se ainda não
                    tiver sido feito.
                  </>,
                ]}
              />
              <SubHeading>Suíte sem nenhum serviço previsto hoje (já vaga)</SubHeading>
              <P>
                Nesse caso a suíte sempre entra numa das duas listas — a pergunta é só limpa ou suja.
                Pra decidir, o sistema olha a <strong>última tarefa registrada</strong> pra ela, de{" "}
                <strong>qualquer tipo</strong>, entre os dias anteriores:
              </P>
              <List
                items={[
                  <>
                    Se essa última tarefa foi especificamente uma <strong>Somente Saída concluída</strong>,
                    a suíte entra em “limpas”.
                  </>,
                  <>
                    Em qualquer outro caso — a última tarefa foi de outro tipo (mesmo uma Saída com
                    Chegada), ou foi uma Somente Saída ainda não concluída, ou a suíte não tem nenhuma
                    tarefa registrada no histórico — ela entra em “sujas”.
                  </>,
                ]}
              />
              <P>
                <strong>Por que uma Saída com Chegada mais antiga não conta como sinal de limpeza,
                mesmo concluída?</strong> Porque uma Saída com Chegada sempre implica um hóspede na
                suíte naquela noite — se ela aparece como a tarefa mais recente de uma suíte que hoje
                está vaga, é sinal de que falta algum registro entre aquele dia e hoje, não uma garantia
                de que a suíte continua limpa desde então.
              </P>
            </div>
          </AccordionPanel>
        </AccordionItem>

        {/* 11. Comissões das camareiras */}
        <AccordionItem value="comissoes">
          <AccordionTrigger>
            <span className="font-heading text-base">
              11. Como funciona o cálculo das comissões das camareiras?
            </span>
          </AccordionTrigger>
          <AccordionPanel>
            <div className="space-y-3">
              <P>
                A tela “Comissões das camareiras” (Módulo operacional) mostra as{" "}
                <strong>duas comissões diferentes</strong> que a equipe recebe, uma embaixo da outra:
                a comissão de 10% do bar por camareira, e a comissão de serviços nas suítes e no café.
                As duas usam o mesmo conceito de <strong>“mês anterior”</strong>, explicado
                primeiro abaixo porque vale pras duas.
              </P>

              <SubHeading>O “mês anterior”</SubHeading>
              <P>
                As duas comissões são fechadas pelo <strong>mês calendário</strong>: o “mês anterior” é
                o mês completo, do dia 1º ao último dia. Por exemplo, a comissão de outubro considera de
                01/10 a 31/10 — e vale como “mês anterior” durante todo novembro.
              </P>

              <SubHeading>Comissão de 10% do bar por camareira</SubHeading>
              <P>
                Cada camareira recebe 10% do valor de toda comanda de bar da piscina que ela lançou
                originalmente (mesmo que outra camareira tenha editado a comanda depois — quem lançou
                é sempre quem recebe; ver pergunta 5). Contas cuja taxa de serviço foi isentada pelo
                hóspede não entram no cálculo. A tela mostra duas colunas lado a lado: “Mês corrente
                (estimativa)” (soma as comandas desde o dia 1º deste mês até hoje, muda dia a dia) e
                “Mês anterior (nome do mês)” — o valor definitivo do mês já encerrado, que não muda
                mais. Essa segunda coluna é sempre calculada na hora, sem precisar de nenhum botão,
                porque a comissão de bar não depende de nada que você edite manualmente.
              </P>

              <SubHeading>Comissão de serviços nas suítes e no café</SubHeading>
              <P>
                O valor total a repartir (“o pote”) é o campo “Valor da comissão por café servido”
                multiplicado pela quantidade de suítes elegíveis pro café da manhã (ver pergunta 4),
                acumulado dia a dia. Pra decidir a fatia de cada camareira, você atribui a cada uma uma{" "}
                <strong>nota de 0 a 10</strong> (começa em 10, com botões de mais/menos) reconhecendo a
                qualidade do trabalho dela — pode editar quando quiser, não é uma nota mensal. A parte de
                cada camareira vem do <strong>percentual dela na quantidade total de serviços
                concluídos</strong> no período (troca, arrumação, somente saída, somente chegada, saída
                com chegada, de todas as camareiras somadas), <strong>multiplicado pela nota dividida por
                10</strong>. Nota 10 paga a parte inteira; nota 0 zera a parte dela. Reduzir a nota de uma
                camareira reduz só a comissão dela — a das outras não muda, e o valor que sobra não é
                redistribuído (por isso o total pago pode ficar menor que o pote).
              </P>
              <P>
                A tela mostra, acima de cada tabela, o <strong>bolo de comissão</strong> (o total de suítes e
                café que seria pago se todas as camareiras tivessem nota 10). A tabela do mês corrente é só
                uma <strong>estimativa</strong> que muda dia a dia, sem notas (considera todas com nota 10). A do <strong>mês anterior</strong> é a
                oficial: a nota de cada camareira é editada direto nela (começa em 10), os valores se
                atualizam na hora — não há botão de calcular — e dá pra baixar um PDF ou enviar por e-mail
                (pra “Cadastrar e-mail de envio”, no menu “Integração”) o demonstrativo com as duas comissões de cada
                camareira e o total geral. No fim da tela, o card <strong>“Registro mensal das comissões”</strong>
                guarda os meses mais antigos: quando o mês vira, o mês que era “mês anterior” passa pra esse
                registro, com os valores (notas e comissões) congelados, e o mês que acabou de fechar assume o
                lugar de “mês anterior”.
              </P>

              <SubHeading>Quem entra no cálculo</SubHeading>
              <P>
                A camareira de teste “admin-camareira” (usada só por você pra ajustes, nunca uma
                camareira de verdade) nunca entra em nenhuma das duas comissões. Já uma camareira de
                verdade que deixou de ser usuária do sistema <strong>continua aparecendo</strong> em
                qualquer tabela ou demonstrativo referente a um período em que ela de fato trabalhou —
                ela só some das telas do dia a dia (como o Planejamento), nunca do histórico de
                comissões. Na direção contrária, uma camareira recém-cadastrada só passa a contar a
                partir do momento do cadastro dela — uma consulta a um período anterior a esse (no
                Histórico, por exemplo) não mostra ela, mesmo que hoje ela já esteja ativa.
              </P>

              <SubHeading>No Histórico</SubHeading>
              <P>
                A coluna “Comissão Suítes e Café” do Histórico (ver pergunta 12) é diferente do{" "}
                tabela do <strong>mês anterior</strong> descrita acima: no Histórico, o valor é
                sempre calculado na hora pro período arbitrário que você escolher no filtro, usando a
                nota atual de cada camareira (a do mês corrente) — a tabela do mês anterior usa a nota
                própria daquele mês.
              </P>
            </div>
          </AccordionPanel>
        </AccordionItem>

        {/* 12. Histórico */}
        <AccordionItem value="historico">
          <AccordionTrigger>
            <span className="font-heading text-base">12. Para que serve a tela “Histórico”?</span>
          </AccordionTrigger>
          <AccordionPanel>
            <div className="space-y-3">
              <P>
                É onde você olha pra trás: escolhe um período (um mês, uma semana, datas específicas) e
                vê tabelas com tudo o que aconteceu naquele intervalo — serviços realizados por suíte,
                por tipo e por camareira (incluindo o tempo médio que cada uma leva do início ao fim de
                um serviço), ocorrências de manutenção mais comuns, consumo de frigobar e bar, mesas do
                café e a coluna “Comissão Suítes e Café” (usando, pra cada mês fechado, o valor
                congelado daquele mês — ver pergunta 4). A tabela “Por camareira — serviços e comissões” mostra, pra cada
                camareira, os serviços realizados (por tipo, total e duração média), a “Comissão Bar”
                (contas cuja taxa foi isentada pelo hóspede não entram — ver pergunta 5) e a “Comissão
                Suítes e Café” no período escolhido. Essa última é calculada na hora, mês a mês, usando a
                nota gravada de cada mês (10 quando nenhuma foi gravada). A camareira de teste
                “admin-camareira” nunca aparece em nenhuma das colunas de comissão. Também dá pra exportar
                essas informações em uma planilha (CSV), caso queira analisar os números em outro
                programa ou guardar um relatório.
              </P>
            </div>
          </AccordionPanel>
        </AccordionItem>

        {/* 13. Lançar compras e despesas (modelo simplificado, desde 01/11/2026) */}
        <AccordionItem value="compras">
          <AccordionTrigger>
            <span className="font-heading text-base">
              13. Como lançar uma compra ou despesa, e o que o sistema faz com ela?
            </span>
          </AccordionTrigger>
          <AccordionPanel>
            <div className="space-y-3">
              <P>
                Este item é o manual de lançamento de compras e despesas. Ele explica, na ordem: as regras de base, as três
                formas de lançar, as verificações que evitam lançamento duplicado e erro de categoria, o prazo para lançar, o
                Relatório de despesas, as categorias de despesa e os centros de custo, as contas recorrentes e o ativo
                permanente. O que acontece com o dinheiro depois do lançamento (o resultado do mês) está na pergunta 14. O
                cálculo da rentabilidade de petiscos e drinks está na pergunta 15. Tudo isto vale para compras e despesas a
                partir de 01/11/2026.
              </P>

              <SubHeading>1. As regras de base</SubHeading>
              <List
                items={[
                  <>
                    O sistema <strong>não controla estoque</strong>. Ninguém “dá baixa” em nada. Tudo o que a pousada compra
                    ou paga no mês é <strong>despesa daquele mês</strong>. A única exceção é o ativo permanente (veja o
                    tópico 10).
                  </>,
                  <>
                    A <strong>data da compra é também a data do pagamento</strong>. Não existe compra a prazo nem parcelada:
                    lance a compra no dia em que ela foi paga.
                  </>,
                  <>
                    O sistema não aceita data <strong>futura</strong> nem data <strong>anterior a 01/11/2026</strong>.
                  </>,
                  <>
                    A <strong>forma de pagamento</strong> (PIX, dinheiro, cartão de débito, cartão de crédito, transferência
                    ou boleto) é só um registro, para você conferir com o extrato do banco. Ela não muda nenhum cálculo.
                  </>,
                  <>
                    <strong>Quem lança:</strong> somente o <strong>administrador</strong>. Lançar, usar a Caixa de conferência,
                    importar a conversa do WhatsApp, <strong>editar</strong> um lançamento antigo, <strong>mover</strong> uma
                    despesa e <strong>aprovar</strong> lançamento atrasado são ações dele. O gerente operacional só consulta o
                    Relatório de despesas e o Resultado mensal, e é quem envia as fotos das notas ao grupo do WhatsApp e exporta
                    a conversa.
                  </>,
                ]}
              />

              <SubHeading>2. As formas de lançar uma compra ou despesa</SubHeading>
              <P>Existem três caminhos.</P>

              <P>
                <strong>Caminho A — Lançamento manual.</strong> Vá em <strong>Módulo gerencial → Lançar compra ou
                despesa</strong>. Preencha, nesta ordem:
              </P>
              <List
                items={[
                  <>
                    <strong>Data da compra</strong> (que é a data do pagamento), <strong>Fornecedor</strong>,{" "}
                    <strong>Número da nota</strong> (opcional) e <strong>Forma de pagamento</strong>.
                  </>,
                  <>
                    Para <strong>cada item da nota</strong>: <strong>Descrição</strong>, <strong>Categoria</strong>,{" "}
                    <strong>Quantidade</strong> e <strong>Valor total (R$)</strong> daquela linha (a quantidade vezes o preço
                    de cada unidade). Se a categoria aceitar ingrediente, aparece também o campo{" "}
                    <strong>Ingrediente</strong> (veja o tópico 4). Use “Adicionar item” para notas com vários itens.
                  </>,
                  <>
                    <strong>Vida útil (meses)</strong>: só para bens duráveis, como um eletrodoméstico. Serve para o sistema
                    decidir se o item é ativo permanente (tópico 10).
                  </>,
                  <>
                    A caixa <strong>Ativo permanente</strong>. Em <strong>Observações</strong> você escreve o que quiser
                    guardar sobre a compra. Não existe mais a caixa “Despesa recorrente”: contas que se repetem todo mês
                    (salários, energia, internet etc.) são pagas pela tela Contas recorrentes a pagar (tópico 9).
                  </>,
                  <>
                    Confira o <strong>Total da nota</strong> que aparece embaixo e clique em <strong>Lançar compra</strong>.
                  </>,
                ]}
              />

              <P>
                <strong>Caminho B — Pelo WhatsApp (Caixa de conferência).</strong> É o caminho para os recibos e notas que o
                pessoal fotografa e envia no grupo de compras. O gerente exporta a conversa e o administrador faz o resto.
                Siga esta ordem:
              </P>
              <List
                items={[
                  <>
                    <strong>No celular</strong> (não no computador), abra o grupo de notas e toque em ⋮ → Mais → Exportar
                    conversa → <strong>Incluir mídia</strong>. O WhatsApp Web e o WhatsApp do computador exportam só o texto,
                    sem as fotos e sem os PDFs; por isso o celular é obrigatório.
                  </>,
                  <>
                    Envie o arquivo <strong>.zip</strong> que foi gerado para o computador (por e-mail ou Google Drive, por
                    exemplo).
                  </>,
                  <>
                    Vá em <strong>Módulo gerencial → Caixa de conferência de compras → Importar conversa do WhatsApp</strong> e
                    escolha o arquivo. Aguarde: cada nota é lida uma de cada vez e isso leva alguns instantes. Não feche a tela
                    até terminar.
                  </>,
                  <>
                    Cada <strong>foto de nota</strong>, junto com as mensagens escritas pela mesma pessoa logo depois dela
                    (que servem de explicação, como “material de limpeza”), vira um <strong>cartão</strong> na Caixa de
                    conferência.
                  </>,
                  <>
                    Em cada cartão você tem estas opções: <strong>abrir o item</strong> (a foto fica ao lado de um formulário
                    já preenchido pela IA; você corrige o que precisar e clica em Lançar compra); <strong>Salvar</strong>{" "}
                    (lança a nota exatamente como a IA leu, sem abrir); <strong>X</strong> (descarta o que não é compra, como
                    uma conversa solta ou um comprovante repetido).
                  </>,
                  <>
                    Para os cartões em que a IA classificou como Alimentos mas não achou ingrediente do bar, existe um quadro
                    à parte no topo, <strong>“Confirmar em lote”</strong> (tópico 5).
                  </>,
                  <>
                    Se a IA <strong>não conseguiu ler</strong> uma nota (aparece o aviso em vermelho — por exemplo, porque a
                    chave de acesso à IA venceu ou o crédito acabou), não é preciso importar o arquivo de novo: depois de
                    resolver o problema, use o botão <strong>Ler novamente com a IA</strong> no cartão (ou dentro da nota), ou{" "}
                    <strong>Ler novamente todas as notas com erro</strong> no topo da Caixa de conferência. A foto já guardada
                    é lida outra vez, uma nota de cada vez; não feche a tela até terminar.
                  </>,
                  <>
                    <strong>Data da nota.</strong> As notas são lidas no formato brasileiro (dia/mês/ano). Como a IA às vezes
                    inverte dia e mês (02/12 lido como 12/02), o sistema confere a data lida com a data da mensagem do
                    WhatsApp: a nota precisa ser do dia da mensagem ou de até 60 dias antes. Se não for, ele tenta a data com
                    dia e mês trocados e, se ainda não fizer sentido, usa a data da mensagem. Nos dois casos a nota mostra um
                    aviso amarelo “A IA leu…” para você conferir na foto. Compras já lançadas cuja data ficou longe da data da
                    mensagem aparecem no topo da Caixa de conferência, no card “Compras já lançadas com data suspeita”, com a
                    data provável; corrija pelo botão Editar do Relatório de despesas.
                  </>,
                ]}
              />
              <P>
                <strong>A IA nunca lança nada sozinha.</strong> Ela só prepara o cartão. Quem lança é você.
              </P>

              <P>
                <strong>As contas que se repetem todo mês não passam por aqui.</strong> Salários, energia, água, internet,
                honorários, impostos fixos e distribuição de lucros são pagos e registrados na tela{" "}
                <strong>Contas recorrentes a pagar</strong> (tópico 9). Envie pelo WhatsApp só as compras que não se repetem.
              </P>

              <SubHeading>3. O que a IA preenche, e o que ela nunca faz</SubHeading>
              <P>
                A IA preenche, em cada cartão: a data, o fornecedor, o número da nota, a forma de pagamento, o total, os itens
                da nota, a <strong>categoria</strong> de cada item, o <strong>ingrediente</strong> (somente quando o item é
                um dos ingredientes cadastrados em Ingredientes de bar da piscina) e, para bens duráveis, uma estimativa da
                vida útil. Ela <strong>só escolhe categorias que já existem</strong>. Ela <strong>nunca cria categoria nem
                ingrediente novo</strong>. Quando o item não corresponde a nenhum ingrediente, ela apenas escolhe a categoria
                de despesa. A foto e o texto sempre ficam disponíveis para você conferir.
              </P>

              <SubHeading>4. Ingrediente e categoria: o que o campo “Ingrediente” faz</SubHeading>
              <P>
                O campo “Ingrediente” só aparece nas categorias <strong>Alimentos</strong>,{" "}
                <strong>Bebidas quentes</strong> e <strong>Demais bebidas</strong>. Ele serve para marcar que aquele item é
                um insumo de algum petisco ou drink do cardápio do bar. Em Alimentos, marcar o ingrediente muda para onde vai o
                custo (parte para o Bar, parte para o Café). Nas duas categorias de bebidas, o centro de custo é o mesmo com ou
                sem ingrediente; o ingrediente só decide se aquele gasto entra na rentabilidade dos drinks (pergunta 15).
              </P>

              <SubHeading>5. As verificações que evitam lançamento duplicado e erro de categoria</SubHeading>
              <P>
                <strong>Contra lançamento duplicado, o sistema faz duas verificações:</strong>
              </P>
              <List
                items={[
                  <>
                    <strong>Mesma mensagem.</strong> Na importação do WhatsApp, o sistema guarda a identificação de cada
                    mensagem (dia, hora, quem enviou e o nome do arquivo da foto). Se você ler o mesmo arquivo de novo, as
                    mensagens que já entraram são puladas. Isso vale mesmo para as que você já lançou ou descartou.
                  </>,
                  <>
                    <strong>Compra parecida.</strong> Para cada nota, o sistema compara o conteúdo com as compras já lançadas
                    e com as outras notas que estão na Caixa. Ele considera <strong>possível duplicata</strong> quando: (a)
                    o número da nota é o mesmo e o fornecedor é parecido ou o valor é o mesmo; ou (b) o valor total é o mesmo,
                    a data tem no máximo 3 dias de diferença e o fornecedor é parecido (ou está em branco). “Parecido”
                    ignora acentos, maiúsculas e palavras como “Ltda” e “S/A”.
                  </>,
                ]}
              />
              <P>
                Quando acha uma possível duplicata, o sistema mostra um aviso em âmbar, “Possível duplicata”, na lista da Caixa
                e dentro da nota, dizendo qual compra parece igual. Essa nota <strong>sai do “Confirmar em lote” e do botão
                “Salvar” rápido</strong>: ela só é lançada se você abrir o item. Ao clicar em Lançar compra (numa nota da
                Caixa ou no lançamento manual), o sistema abre uma pergunta: “Esta compra parece já estar lançada. Lançar
                mesmo assim?”. O sistema <strong>só avisa</strong>: duas compras iguais de verdade são possíveis (por exemplo,
                duas compras no mesmo dia, no mesmo valor), e você decide. Atenção: o aviso pode não aparecer se a nota não tem
                número, se o nome do fornecedor está muito diferente ou se o valor mudou. Por isso vale conferir o Relatório de
                despesas de vez em quando.
              </P>
              <P>
                <strong>Um caso à parte: o comprovante de uma conta recorrente.</strong> Se o fornecedor ou a descrição de uma
                nota da Caixa é parecido com uma conta cadastrada em <strong>Contas recorrentes a pagar</strong> (e o valor é
                compatível), a nota ganha o aviso <strong>“⚠ Conta recorrente”</strong>. Ela sai do “Salvar” rápido e do lote,
                porque lançá-la aqui contaria a mesma despesa duas vezes: registre o pagamento na tela Contas recorrentes a pagar e
                descarte a nota com o X. Se for de fato outra despesa, abra o item e lance mesmo assim.
              </P>
              <P>
                <strong>Contra erro de categoria e de destino do custo:</strong>
              </P>
              <List
                items={[
                  <>
                    Cada item mostra a linha <strong>“Destino do custo”</strong>, que diz para onde o gasto vai. Exemplos:
                    “Café 100%”, “Bar 100%”, “Hospedagem 100%”, “Bar × Frigobar, pelas vendas do mês”.
                  </>,
                  <>
                    Quando a categoria é Alimentos e não há ingrediente, o aviso fica em <strong>âmbar</strong> e diz “confira:
                    se for insumo do bar, escolha o ingrediente”. Sem ingrediente, o gasto vai 100% para o Café da manhã.
                  </>,
                  <>
                    O seletor de ingrediente mostra <strong>só os ingredientes do tipo da categoria</strong>: em Alimentos
                    só aparecem alimentos (cafés inclusive); em Bebidas quentes só bebidas quentes; em Demais bebidas só
                    demais bebidas.
                  </>,
                  <>
                    Na leitura pela IA, o <strong>ingrediente manda na categoria</strong>: se a IA identifica um ingrediente
                    (por exemplo, cachaça) e a categoria que ela escolheu não combina com o tipo dele, o sistema troca a
                    categoria pela correta (Bebidas quentes, no exemplo).
                  </>,
                  <>
                    O botão <strong>“Salvar” rápido</strong> só funciona quando o destino do custo é certo. Se falta a
                    categoria, é preciso abrir o item. Se a categoria é Alimentos e não há ingrediente, o cartão vai para o
                    quadro <strong>“Confirmar em lote”</strong>.
                  </>,
                  <>
                    <strong>Confirmar em lote:</strong> o quadro lista essas notas, com data, fornecedor, total e itens. Você
                    marca as que quiser (ou usa “Selecionar todas”) e clica em <strong>Confirmar selecionadas</strong>. O
                    sistema lança todas como despesa do <strong>Café da manhã (100%)</strong>, sem ingrediente. Se algum item
                    for, na verdade, insumo do bar, abra aquela nota (link “Abrir para conferir ou editar”) e escolha o
                    ingrediente antes de lançar. Notas sem categoria nunca entram no lote.
                  </>,
                  <>
                    <strong>Campos obrigatórios:</strong> cada item precisa de descrição, categoria (exceto ativo permanente),
                    quantidade maior que zero e valor maior que zero.
                  </>,
                  <>
                    Se mesmo assim um lançamento sair errado, o administrador corrige com o botão <strong>Editar</strong> do
                    Relatório de despesas (tópico 7).
                  </>,
                ]}
              />

              <SubHeading>6. O prazo para lançar: o mês fecha, mas há 30 dias de tolerância</SubHeading>
              <P>
                O mês “fecha” no último dia. Mesmo assim, você ainda pode lançar compras daquele mês por mais{" "}
                <strong>30 dias</strong>: elas entram sozinhas, com o selo <strong>“Lançado após o fechamento do mês”</strong>
                no relatório. Depois de 30 dias, a compra fica <strong>pendente de aprovação</strong>, em{" "}
                <strong>vermelho</strong> no relatório, e <strong>não conta no resultado do mês</strong> enquanto o
                administrador não clicar em <strong>Aprovar</strong> (ela passa a contar) ou <strong>Cancelar</strong> (ela é
                descartada). O mesmo prazo vale para <strong>editar</strong> uma despesa. A receita de bar, de frigobar e de
                hospedagem segue a mesma regra (pergunta 14). Esses 30 dias são a regra padrão do sistema.
              </P>

              <SubHeading>7. O Relatório de despesas (regime caixa)</SubHeading>
              <P>
                Fica em <strong>Módulo gerencial → Relatório de despesas</strong>. “Regime caixa” significa que cada compra
                aparece no dia em que foi paga. A tela mostra o <strong>mês</strong> que você escolher (use as setas para
                trocar de mês) e lista <strong>cada compra e despesa, uma por vez, em ordem da data</strong>. Ela serve para
                você <strong>conferir com o extrato do banco</strong> e para auditar o que foi lançado.
              </P>
              <P>Para cada compra, o relatório mostra:</P>
              <List
                items={[
                  <>
                    A <strong>data</strong>, o <strong>fornecedor</strong>, o <strong>número da nota</strong> (se houver) e o{" "}
                    <strong>valor total</strong>.
                  </>,
                  <>
                    Selos: “Lançado após o fechamento do mês”, “WhatsApp”, “Recorrente” (lançamento automático antigo, até dezembro de
                    2026) ou “Conta recorrente” (paga pela tela Contas recorrentes a pagar), a forma
                    de pagamento, “Cancelado” e, em vermelho, “Mais de 30 dias após o fechamento — aguarda aprovação”.
                  </>,
                  <>
                    Os <strong>itens</strong> da compra, cada um com a categoria, o ingrediente (se houver), o valor e a linha{" "}
                    <strong>“→ destino do custo”</strong>.
                  </>,
                  <>
                    No fim, o <strong>Total do mês</strong>, que <strong>não inclui</strong> compras canceladas nem pendentes.
                    Os itens de <strong>ativo permanente</strong> não aparecem aqui, porque não são despesa do mês.
                  </>,
                ]}
              />
              <P>O administrador tem mais três recursos no relatório:</P>
              <List
                items={[
                  <>
                    <strong>Editar</strong>, em cada compra, até 30 dias depois do fim do mês dela. Dá para alterar a data, o
                    fornecedor, o número da nota, a forma de pagamento e as observações; e, em cada item, a descrição, a
                    categoria, o ingrediente, a quantidade, o valor, o <strong>mês de competência</strong> (o mês do resultado em
                    que a despesa entra; em branco = o mês da compra) e o <strong>tratamento</strong> (despesa normal,
                    distribuição de lucros, pagamento de 13º ou pagamento de férias — veja a pergunta 14). O total é
                    recalculado. Ao trocar a categoria de um item, escolha o ingrediente de novo.
                  </>,
                  <>
                    <strong>Mover</strong>, em cada item: “Mover para ativo permanente” (o item vira um bem do inventário e{" "}
                    <strong>sai</strong> do relatório). Para transformar uma despesa em conta que se repete todo mês,
                    cadastre-a em Contas recorrentes a pagar. O caminho de volta, de ativo permanente para
                    despesa, fica no Inventário de ativo permanente.
                  </>,
                  <>
                    <strong>Aprovar</strong> ou <strong>Cancelar</strong> as compras pendentes em vermelho.
                  </>,
                ]}
              />
              <P>
                O relatório também tem o botão <strong>Lançar compra</strong>. O relatório é em regime de caixa: cada despesa
                aparece no mês em que foi paga, mesmo quando entra no Resultado mensal em outro mês (competência). Os pagamentos
                feitos pela tela Contas recorrentes a pagar aparecem aqui com o selo “Conta recorrente”. O gerente operacional não vê
                esses pagamentos (salários, distribuição de lucros, 13º, contas fixas) linha a linha, nem os dados para pagamento
                (CPF/CNPJ, chave PIX, código de barras): para ele aparecem só os totais, no Resultado mensal.
              </P>

              <SubHeading>8. Categorias de despesa, prazo de consumo e centros de custo</SubHeading>
              <P>
                As categorias ficam em <strong>Módulo gerencial → Listas gerenciais → Categorias de despesa e centros de
                custo</strong>. Toda compra é classificada em uma categoria, e cada categoria tem duas características: um{" "}
                <strong>prazo de consumo</strong> e uma <strong>regra de divisão entre os centros de custo</strong>.
              </P>
              <P>
                <strong>Prazo de consumo (em dias).</strong> Prazo 1 significa consumo imediato: a compra cai inteira no mês em
                que foi paga. Prazo maior (por exemplo, 30 dias para material de limpeza) significa que a compra é consumida
                aos poucos: o sistema divide o valor igualmente pelos dias, <strong>a partir da data da compra</strong>, e
                distribui entre os meses. Exemplo: uma compra de R$ 300,00 de material de limpeza paga no dia 20 de novembro,
                com prazo de 30 dias, vale R$ 10,00 por dia. De 20 a 30 de novembro são 11 dias, ou seja, R$ 110,00 em
                novembro; os outros R$ 190,00 caem em dezembro.
              </P>
              <P>
                <strong>Centros de custo.</strong> Existem quatro: <strong>Hospedagem, Bar, Café da manhã e Frigobar</strong>.
                O custo de cada compra é dividido entre eles pela regra da categoria. As categorias já cadastradas são estas
                (os valores iniciais podem ser editados por você):
              </P>
              <List
                items={[
                  <>
                    <strong>Alimentos</strong> (prazo de 1 dia para itens sem ingrediente): se o item tem ingrediente, o custo
                    se divide entre Bar e Café conforme o percentual do Bar cadastrado no ingrediente; sem ingrediente, vai
                    100% para o Café. Cada ingrediente de alimento tem o seu próprio prazo de consumo (30 dias quando
                    cadastrado). Você o ajusta na própria tela: clique em “Itens de Alimentos e prazo de consumo de cada um”,
                    dentro do card Alimentos. Os cafés (em pó, em cápsula, expresso) são tratados como alimentos.
                  </>,
                  <>
                    <strong>Bebidas quentes</strong> (prazo de 1 dia): destilados, vinhos e outras bebidas alcoólicas que não
                    são cerveja (cachaça, uísque, vodka, gim, Campari, vinhos…). Vão <strong>100% para o Bar</strong>.
                  </>,
                  <>
                    <strong>Demais bebidas</strong> (prazo de 1 dia): cervejas, águas, refrigerantes e água de coco. O custo se
                    divide entre <strong>Bar e Frigobar</strong> na proporção das quantidades vendidas no mês: as bebidas
                    vendidas nas comandas do bar contra as unidades lançadas no frigobar. Sem nenhuma venda no mês, divide
                    meio a meio.
                  </>,
                  <>
                    <strong>Materiais de limpeza, Amenities, Materiais de piscina, Materiais de lavanderia, Materiais de
                    jardinagem e Materiais de escritório</strong> (prazo de 30 dias): 100% Hospedagem.
                  </>,
                  <>
                    <strong>Despesas de consumo</strong> (luz, água, gás, internet; prazo de 1 dia): 40% Hospedagem, 30% Café
                    da manhã e 30% Bar.
                  </>,
                  <>
                    <strong>Despesas de pessoal administrativo, Despesas de marketing, Despesas de pessoal operacional e
                    Despesas de reforma e manutenção</strong> (prazo de 1 dia): 100% Hospedagem.
                  </>,
                  <>
                    <strong>Impostos</strong> (prazo de 1 dia): <strong>não entram em nenhum centro</strong>. Aparecem só no fim
                    do Resultado mensal, antes do lucro final.
                  </>,
                ]}
              />
              <P>
                Nesta tela você também pode <strong>criar categorias novas</strong> (botão “Nova categoria”, com nome, prazo de
                consumo e o percentual de cada centro, que deve somar 100) e desativar categorias que não usa mais. Nas
                categorias de divisão por percentuais (como Despesas de consumo e Bebidas quentes) você pode mudar o prazo e os
                percentuais. Em <strong>Alimentos</strong> e <strong>Demais bebidas</strong> a regra de divisão é fixa do
                sistema (explicada acima): só o prazo, o nome e a chave de ativa se editam. A mudança vale para os cálculos dali em diante e também quando você olha meses já lançados, porque
                o resultado é sempre recalculado com as regras do momento.
              </P>

              <SubHeading>9. Contas recorrentes a pagar</SubHeading>
              <P>
                São as contas que se repetem todo mês: contas de consumo (energia, água, internet), pessoal (salários,
                pró-labore, FGTS, INSS, transporte, cesta básica), administrativas (contabilidade, finanças, Stays, marketing),
                impostos (Simples Nacional, IPTU) e distribuição de lucros. Elas ficam em{" "}
                <strong>Módulo gerencial → Contas recorrentes a pagar</strong>, em ordem de vencimento. A tela começa pelos
                vencimentos de <strong>janeiro de 2027</strong>. Só o administrador registra pagamentos e muda cadastros; o
                gerente operacional só consulta. A antiga lista “Itens recorrentes”, que lançava a despesa sozinha todo mês,
                foi desligada.
              </P>
              <P>
                <strong>O que a tela mostra:</strong> no alto, quanto está vencido, quanto vence hoje, nos próximos 7 dias, a
                pagar no mês e já pago no mês. Abaixo, as contas do mês (por data ou por grupo), cada uma com o valor previsto,
                o mês de competência e a situação em cores: vencida (vermelho), vence hoje, próxima (até 3 dias), a vencer,
                paga ou “não haverá”. Se o vencimento cai num fim de semana ou feriado, aparece o aviso de que costuma passar
                para o próximo dia útil. As contas vencidas de meses anteriores ficam num quadro à parte, no topo.
              </P>
              <P>
                <strong>Registrar o pagamento:</strong> clique em <strong>Registrar pagamento</strong> e informe a data, o
                valor pago (pode ser diferente do previsto — energia e água variam), a forma de pagamento, de onde saiu o
                dinheiro (banco ou caixa) e, se quiser, o comprovante. O sistema cria sozinho a despesa no Relatório de
                despesas (com a data do pagamento) e no Resultado mensal (no mês de competência), e o próximo valor previsto
                passa a ser o último pago. Errou? Use <strong>Desfazer</strong> (até 30 dias depois do fim do mês do
                pagamento). Se uma conta não vai existir naquele mês, marque “não haverá”.
              </P>
              <P>
                <strong>Mês de competência:</strong> cada conta tem uma regra. A regra padrão é{" "}
                <strong>“mês anterior ao pagamento”</strong>: o salário pago em 05/01 é despesa de dezembro, a energia paga em
                janeiro é despesa de dezembro. Algumas contas usam “mesmo mês” (por exemplo, o adiantamento de quinzena pago
                no dia 15) e o IPTU é <strong>rateado em 12 meses</strong> do ano.
              </P>
              <P>
                <strong>Cadastros na mesma tela:</strong> “Contas cadastradas” (nome, grupo, categoria, valor previsto, dia de
                vencimento, regra de competência, dados para pagamento como chave PIX; desative para parar sem apagar), “De
                onde sai o dinheiro” (contas bancárias e caixa) e “Salários para provisão de 13º e férias” (veja a pergunta
                14). Contas novas aparecem a partir do mês corrente. A tela já está preparada para, no futuro, ler o extrato do
                banco automaticamente.
              </P>
              <P>
                <strong>Onde se edita:</strong> só em “Contas cadastradas”, pelo lápis de cada conta. As contas do mês não têm
                lápis. Ao salvar a conta cadastrada, as contas dela ainda em aberto passam a ter o novo valor previsto e, se o
                dia de vencimento mudou, o novo dia (no mesmo mês em que já venciam). O valor efetivamente pago continua sendo
                informado em “Registrar pagamento”.
              </P>


              <SubHeading>10. Ativo permanente</SubHeading>
              <P>
                Ativo permanente é um bem durável, como uma geladeira ou uma televisão. Ele <strong>não é despesa do
                mês</strong>: o dinheiro gasto não entra no Resultado mensal, porque o bem continua existindo e sendo usado.
                O sistema <strong>não calcula depreciação</strong>.
              </P>
              <P>
                <strong>O critério.</strong> Um item é ativo permanente quando as duas condições abaixo são verdadeiras ao
                mesmo tempo:
              </P>
              <List
                items={[
                  <>
                    o <strong>valor de cada unidade</strong> (o valor da linha dividido pela quantidade) é{" "}
                    <strong>igual ou maior que R$ 1.200,00</strong>; e
                  </>,
                  <>
                    a <strong>vida útil</strong> é <strong>maior que 12 meses</strong>.
                  </>,
                ]}
              />
              <P>
                Os dois números (R$ 1.200,00 e 12 meses) podem ser alterados em <strong>Listas gerenciais → Categorias de
                despesa e centros de custo</strong>, no card <strong>“Ativo permanente”</strong> (campos “Valor mínimo do
                item” e “Vida útil mínima”, e o botão “Salvar parâmetros”).
              </P>
              <P>
                <strong>Como o item é marcado.</strong> Ao preencher o valor, a quantidade e a vida útil de um item, o sistema
                marca sozinho a caixa “Ativo permanente” se o critério for atendido. A IA estima a vida útil dos bens
                duráveis que lê na nota. Você pode marcar ou desmarcar a caixa à mão, e o botão <strong>Mover</strong> do
                Relatório de despesas também faz essa mudança depois do lançamento.
              </P>
              <P>
                <strong>O que acontece.</strong> O item não entra como despesa e some do Relatório de despesas. O sistema
                cria o bem no <strong>Inventário de ativo permanente</strong> (<strong>Módulo gerencial → Inventário de ativo
                permanente</strong>), com o nome, a data e o valor da compra. O inventário mostra os bens agrupados por
                categoria, com marca e modelo, local, data da compra, valor, garantia e fornecedor (quando essas informações
                existem), e o valor total. Cada bem tem um botão <strong>Mover</strong> que o devolve para despesa (você
                escolhe a categoria da despesa; o sistema só aceita isso para compras a partir de 01/11/2026).
              </P>
              <P>
                <strong>Categorias e tipos de bens.</strong> Ficam em <strong>Listas gerenciais → Plano de itens de ativo
                permanente</strong>: você organiza as categorias (por exemplo, “Máquinas”) e, dentro de cada uma, os tipos de
                bem (por exemplo, “Liquidificador”). Um bem novo, quando criado a partir de uma compra, entra na primeira
                categoria da lista.
              </P>
            </div>
          </AccordionPanel>
        </AccordionItem>

        {/* 14. Resultado mensal */}
        <AccordionItem value="resultado-mensal">
          <AccordionTrigger>
            <span className="font-heading text-base">14. Como é calculado o Resultado mensal?</span>
          </AccordionTrigger>
          <AccordionPanel>
            <div className="space-y-3">
              <P>
                O <strong>Resultado mensal</strong> (<strong>Módulo gerencial → Resultado mensal</strong>, para o
                administrador e, só para consulta, para o gerente operacional) mostra, mês a mês, quanto a pousada ganhou e quanto gastou, separado por{" "}
                <strong>centro de custo</strong>, e termina com o <strong>lucro operacional gerencial</strong> do mês. Use as
                setas no alto para trocar de mês. O resultado é calculado na hora, sempre que você abre a tela, a partir das
                compras lançadas, das contas de bar e frigobar e dos dados da Stays. Nada precisa ser “fechado” à mão.
              </P>
              <P>
                <strong>Regime de competência.</strong> Cada despesa entra no mês a que ela se refere, não no mês em que foi
                paga. Por exemplo: o salário pago em 05/01 é despesa de dezembro; o salário pago no início de dezembro é despesa
                de novembro. As contas pagas pela tela Contas recorrentes a pagar já entram no mês certo sozinhas. As compras do
                dia a dia (mercado, feira, material) entram no mês da compra, como sempre — inclusive o DAS de diferencial de
                alíquota, tratado como compra. O mês de competência de qualquer item pode ser corrigido pelo botão Editar do
                Relatório de despesas.
              </P>
              <P>
                <strong>Resultado provisório (previsão).</strong> Enquanto uma conta recorrente de um mês ainda não foi paga,
                o resultado daquele mês usa o <strong>valor previsto</strong> dela, marcado como “(previsto)”, e um quadro
                amarelo no alto lista essas contas. Assim o mês em andamento já mostra um lucro mais próximo do real. Quando a
                conta é paga, o previsto some e entra o valor pago.
              </P>
              <P>
                <strong>Provisão de 13º salário e de férias.</strong> Todo mês entra nas despesas de pessoal 1/12 do 13º de
                todos os salários cadastrados em “Salários para provisão de 13º e férias”, com mais 8% de FGTS — a partir de
                novembro de 2026. A provisão de férias (1/12 do salário mais 1/3, com FGTS) começa em janeiro de 2027. Por isso,
                quando o 13º ou as férias são de fato pagos, esse pagamento <strong>não entra de novo</strong> no resultado.
              </P>
              <P>
                <strong>Distribuição de lucros</strong> não é despesa: aparece depois do lucro, na linha “(−) Distribuição de
                lucros”, seguida de “Lucro depois da distribuição”. As distribuições recorrentes ainda não pagas também
                aparecem como previstas.
              </P>
              <P>
                No alto da tela, uma linha de status diz em que fase está o mês: <strong>“Mês em andamento — resultado
                parcial”</strong> (o mês ainda não acabou), <strong>“Mês fechado”</strong> (acabou, mas ainda aceita
                lançamentos tardios por 30 dias) ou <strong>“Mês consolidado”</strong> (a tolerância de 30 dias terminou). Ela
                também informa quantas despesas foram lançadas depois do fechamento.
              </P>

              <SubHeading>1. O bloco “Receitas”</SubHeading>
              <List
                items={[
                  <>
                    <strong>Hospedagem bruta:</strong> a soma do valor das diárias vendidas no mês, vindo da Stays (é a mesma
                    base da tela Indicadores). Entram reservas confirmadas, pré-reservas e contratos; reservas canceladas não
                    entram; diárias gratuitas valem zero; taxas e impostos da reserva ficam de fora. Cada diária pertence ao
                    dia em que começa, então uma reserva que atravessa a virada do mês dá a cada mês a sua parte.
                  </>,
                  <>
                    <strong>(−) Comissão dos canais de venda:</strong> o que os canais cobram da pousada. Para Booking, Airbnb
                    e Decolar, é o valor em reais que a própria Stays informa em cada reserva. Para a Expedia, é o percentual
                    cadastrado na tela Indicadores, aplicado sobre a receita dela. Reservas diretas não têm comissão.
                  </>,
                  <>
                    <strong>Hospedagem líquida:</strong> a hospedagem bruta menos a comissão dos canais. É esse valor que
                    conta como receita do centro Hospedagem.
                  </>,
                  <>
                    <strong>Bar — consumo:</strong> a soma de (quantidade × preço no momento do pedido) de todas as comandas
                    do bar da piscina <strong>lançadas no mês</strong>, sem as comandas canceladas. A data que vale é a data
                    em que a comanda foi lançada, não a do pagamento.
                  </>,
                  <>
                    <strong>Bar — taxa de serviço:</strong> 10% sobre o consumo do bar, salvo nas contas em que a camareira
                    isentou a taxa (nessas, é zero).
                  </>,
                  <>
                    <strong>Frigobar:</strong> a soma de (quantidade × preço) de tudo o que foi lançado no frigobar{" "}
                    <strong>naquele mês</strong>.
                  </>,
                  <>
                    <strong>Total das receitas:</strong> hospedagem líquida + bar (consumo e taxa) + frigobar.
                  </>,
                ]}
              />
              <P>
                <strong>Regra importante sobre bar e frigobar:</strong> só contam as contas já <strong>fechadas ou
                pagas</strong>. Uma conta ainda aberta ou reaberta não entra enquanto não for fechada. O que está nessa
                situação aparece numa frase abaixo das receitas: “Contas ainda abertas, a fechar (não contam enquanto não
                fecharem): bar R$ … · frigobar R$ …”. Se uma conta só for fechada <strong>depois de 30 dias do fim do
                mês</strong>, a receita dela fica num quadro vermelho no alto, <strong>“Aguardando aprovação do
                admin”</strong>, e só entra no resultado se você clicar em <strong>Aprovar</strong> (clicando em Cancelar,
                ela é descartada). Com a hospedagem é parecido: passados os 30 dias, o valor do mês fica “congelado”; se a
                Stays corrigir esse mês depois (por exemplo, uma reserva alterada), a diferença aparece no quadro vermelho com
                o botão <strong>Aceitar correção</strong>.
              </P>

              <SubHeading>2. Um bloco para cada centro de custo</SubHeading>
              <P>
                Em seguida vêm três blocos: <strong>Hospedagem com café da manhã, Bar e Frigobar</strong>. O café é oferecido dentro da diária (não é cobrado à parte), por isso ele não é um centro separado: aparece como despesa do bloco de Hospedagem. Cada bloco mostra:
              </P>
              <List
                items={[
                  <>
                    <strong>Receita:</strong> Hospedagem = a hospedagem líquida; Bar = consumo mais taxa de serviço;
                    Frigobar = o total do frigobar.
                  </>,
                  <>
                    Abaixo de “Receita”, o título <strong>“Despesas”</strong> e uma linha <strong>“(−) nome da categoria”</strong> para cada categoria de despesa que teve gasto nesse
                    centro no mês, já com a parte que cabe a ele.
                  </>,
                  <>
                    <strong>Total das despesas</strong> do centro e <strong>Resultado do centro</strong> (receita menos
                    despesas). No bloco de Hospedagem, depois do total das despesas vêm as <strong>Despesas de café da manhã</strong> (categorias e total), o <strong>custo de café da manhã por diária</strong> (total do café ÷ diárias vendidas no mês, não importa quantos hóspedes) e o <strong>custo por hóspede</strong> (total do café ÷ hóspedes-diária: em cada diária vendida conta o número de hóspedes da reserva, com 1, 2 ou 3 pessoas, dado que vem da Stays). Por fim, o <strong>total das despesas de hospedagem + café</strong> e o <strong>resultado da Hospedagem com café da manhã</strong>.
                  </>,
                ]}
              />
              <P>
                <strong>De onde vêm as despesas de cada centro.</strong> O sistema pega cada compra do mês e faz três passos:
                (1) <strong>descobre quanto da compra pertence a este mês</strong>, pelo prazo de consumo da categoria
                (uma compra com prazo de 30 dias é dividida por dia entre os meses; veja o tópico 8 da pergunta 13); (2){" "}
                <strong>divide esse valor entre os centros</strong>, pela regra da categoria (por exemplo, Despesas de
                consumo: 40% Hospedagem, 30% Café, 30% Bar; Alimentos com ingrediente: conforme o percentual do Bar do
                ingrediente); (3) <strong>soma</strong> tudo por categoria e centro. Exemplo: R$ 1.000,00 de energia
                elétrica pagos no mês viram R$ 400,00 de despesa da Hospedagem, R$ 300,00 do Café da manhã e R$ 300,00 do
                Bar.
              </P>
              <P>
                O custo das categorias “Demais bebidas” se divide entre Bar e Frigobar na proporção das quantidades vendidas
                no mês. Essa proporção aparece, em porcentagem do Bar, na nota no pé da tela (“Demais bebidas foram divididas
                entre Bar e Frigobar na proporção das quantidades do mês (Bar X%)”).
              </P>

              <SubHeading>3. O bloco “Resultado total”</SubHeading>
              <List
                items={[
                  <>
                    <strong>Receitas:</strong> o total das receitas.
                  </>,
                  <>
                    <strong>(−) Despesas dos centros:</strong> a soma das despesas dos quatro centros.
                  </>,
                  <>
                    <strong>Resultado antes dos impostos:</strong> receitas menos despesas dos centros.
                  </>,
                  <>
                    <strong>(−) Impostos:</strong> tudo o que foi lançado na categoria Impostos, que não pertence a nenhum
                    centro.
                  </>,
                  <>
                    <strong>Lucro operacional gerencial do mês:</strong> o resultado antes dos impostos menos os impostos.
                    É o número final do mês.
                  </>,
                ]}
              />

              <SubHeading>4. O que não entra no resultado</SubHeading>
              <List
                items={[
                  <>Itens de <strong>ativo permanente</strong> e qualquer <strong>depreciação</strong>.</>,
                  <>Controle de <strong>estoque</strong> (não existe).</>,
                  <>Compras <strong>canceladas</strong> e compras <strong>pendentes de aprovação</strong>.</>,
                  <>Compras com data <strong>anterior a 01/11/2026</strong>.</>,
                  <>Contas de bar e frigobar ainda <strong>não fechadas</strong>.</>,
                ]}
              />

              <SubHeading>5. Como conferir um número</SubHeading>
              <P>
                Para conferir as despesas, abra o <strong>Relatório de despesas</strong> do mesmo mês: cada compra mostra o
                destino do custo. Para conferir a hospedagem, compare com a tela <strong>Indicadores</strong>. Para conferir
                o bar e o frigobar, veja “Consumo de Bar e Frigobar”. As contas recorrentes pagas aparecem no Relatório de
                despesas no mês do pagamento e, na tela Contas recorrentes a pagar, com o mês de competência.
              </P>
            </div>
          </AccordionPanel>
        </AccordionItem>

        {/* 15. Rentabilidade de Petiscos e Drinks */}
        <AccordionItem value="rentabilidade">
          <AccordionTrigger>
            <span className="font-heading text-base">15. Como é calculada a Rentabilidade de Petiscos e Drinks?</span>
          </AccordionTrigger>
          <AccordionPanel>
            <div className="space-y-3">
              <P>
                A tela <strong>Rentabilidade de Petiscos e Drinks</strong> (<strong>Módulo gerencial → Rentabilidade de
                Petiscos e Drinks</strong>, para o administrador e, só para consulta, para o gerente operacional) responde a uma
                pergunta: <strong>quanto cada petisco e
                cada drink do cardápio custou no mês, e quanto sobrou da venda dele?</strong> Use as setas no alto para
                trocar de mês. É uma <strong>estimativa</strong>, e ela só considera os <strong>ingredientes</strong>.
              </P>

              <SubHeading>1. As três peças que alimentam o cálculo</SubHeading>
              <P>
                <strong>Peça 1 — O Cardápio de bar da piscina</strong> (<strong>Módulo operacional → Listas operacionais →
                Cardápio de bar da piscina</strong>). É a lista de tudo o que o bar vende, com o preço. Cada item tem uma
                categoria, e só há três opções: <strong>Petiscos</strong>, <strong>Drinks</strong> e{" "}
                <strong>Outras bebidas</strong>. Os Drinks atuais são as caipirinhas, caipiroskas e caipifrutas, o gin
                tônica, o Campari e a taxa de rolha; as demais bebidas (cervejas, águas, refrigerantes, sucos…) são Outras
                bebidas. <strong>Só Petiscos e Drinks aparecem na Rentabilidade.</strong> Os itens de Outras bebidas não têm
                custo nem margem acompanhados aqui. O custo deles continua entrando normalmente no Resultado mensal, no centro
                de custo que corresponde a eles. Ao cadastrar um item novo, você escolhe a categoria, escreve o nome, define o
                preço e, para Petiscos e Drinks, preenche a ficha técnica.
              </P>
              <P>
                <strong>Peça 2 — Os Ingredientes de bar da piscina</strong> (<strong>Listas operacionais → Ingredientes de
                bar da piscina</strong>, logo abaixo do Cardápio). É a lista de todos os insumos usados nas receitas. O nome
                traz a unidade de medida, por exemplo “Cachaça (ml)”, “Farinha de trigo (g)” ou “Limão (un)”. Para cada
                ingrediente você informa:
              </P>
              <List
                items={[
                  <>
                    O <strong>Tipo</strong>: Alimento (cafés inclusive), Bebida quente (destilados, vinhos…) ou Demais bebidas
                    (cervejas, águas, refrigerantes).
                  </>,
                  <>
                    Para os <strong>alimentos</strong>: como o gasto se divide e o prazo de consumo. A divisão pode ser{" "}
                    <strong>Bar × Café da manhã</strong> (você informa o percentual que vai para o Bar; o resto vai para o
                    Café) ou <strong>Bar × Frigobar pelas vendas do mês</strong> (usada no café, que também é vendido no
                    frigobar). O <strong>prazo de consumo</strong> (em dias) começa em 30 e pode ser ajustado.
                  </>,
                  <>
                    Para as <strong>bebidas</strong>: nada além do tipo, porque elas seguem o prazo e a divisão da categoria
                    de despesa (Bebidas quentes ou Demais bebidas).
                  </>,
                ]}
              />
              <P>
                Os ingredientes são cadastrados <strong>antes</strong> de criar o petisco ou drink que os usa. O sistema
                nunca cria ingrediente sozinho.
              </P>
              <P>
                <strong>Peça 3 — A ficha técnica</strong> (botão <strong>“Ficha técnica”</strong> em cada item do Cardápio). É
                a receita do item: quais ingredientes entram e <strong>quanto de cada um vai em uma unidade vendida</strong>
                (por exemplo, um pastel de queijo leva 90 g de farinha de trigo e 120 g de queijo muçarela). Regras: use{" "}
                <strong>a mesma medida do ingrediente em todos os produtos</strong> (se o ingrediente é em gramas, escreva
                sempre em gramas); <strong>Petiscos e Drinks só são cadastrados com a ficha técnica</strong> (pelo menos um
                ingrediente) e a ficha nunca pode ficar vazia; para Outras bebidas a ficha é opcional. Na lista do Cardápio, o
                item sem ficha aparece com o aviso “Sem ficha técnica”.
              </P>

              <SubHeading>2. Como a compra entra no cálculo</SubHeading>
              <P>
                Ao lançar uma compra (pergunta 13), a linha que é um insumo do cardápio é ligada a um{" "}
                <strong>ingrediente</strong>. <strong>Só as compras ligadas a um ingrediente entram na Rentabilidade.</strong>{" "}
                Uma compra sem ingrediente (por exemplo, gás ou papel) entra no Resultado mensal, mas não aqui. A{" "}
                <strong>quantidade comprada não é usada</strong> em nenhuma conta; vale o <strong>valor em reais</strong>.
              </P>

              <SubHeading>3. O cálculo, passo a passo</SubHeading>
              <List
                items={[
                  <>
                    <strong>Passo 1 — Vendas do mês.</strong> Para cada produto, o sistema soma as unidades vendidas e a
                    receita (unidades × preço na hora do pedido), nas comandas lançadas no mês, sem as canceladas.
                  </>,
                  <>
                    <strong>Passo 2 — Custo do mês de cada ingrediente.</strong> O sistema pega as compras ligadas ao
                    ingrediente e <strong>distribui o valor pelo prazo de consumo</strong> (alimentos: o prazo do próprio
                    ingrediente; bebidas: o prazo da categoria). Do valor que cabe ao mês, fica só a <strong>parte do
                    Bar</strong>: nos alimentos, o percentual do Bar cadastrado no ingrediente (ou a proporção Bar × Frigobar
                    das vendas, no caso do café); nas Bebidas quentes, 100%; nas Demais bebidas, a proporção Bar × Frigobar
                    das vendas do mês.
                  </>,
                  <>
                    <strong>Passo 3 — Divisão entre os produtos.</strong> O custo do ingrediente é repartido entre os
                    produtos que o usam, <strong>proporcionalmente ao “peso” de cada um</strong>: o peso é as{" "}
                    <strong>unidades vendidas × a quantidade do ingrediente na ficha técnica</strong>.
                  </>,
                  <>
                    <strong>Passo 4 — Os números da tela.</strong> O sistema soma o que cada produto recebeu de todos os
                    ingredientes (isso é o <strong>Custo estimado</strong>), divide pelas unidades vendidas (o{" "}
                    <strong>Custo médio por unidade</strong>), subtrai da receita (o <strong>Resultado</strong>) e divide o
                    resultado pela receita (a <strong>Margem</strong>, em porcentagem).
                  </>,
                ]}
              />
              <P>
                <strong>Exemplo.</strong> Em um mês, a parte do Bar da farinha de trigo foi R$ 50,00. Os produtos que usam
                farinha venderam: Pastel de Queijo, 10 unidades (90 g cada, peso 900); Pastel de Camarão, 5 unidades (90 g,
                peso 450); Filé de Camarão com Macaxeira, 5 unidades (30 g, peso 150). O peso total é 1.500. Então o Pastel de
                Queijo recebe R$ 30,00, o Pastel de Camarão R$ 15,00 e o Filé de Camarão R$ 5,00 do custo da farinha. O
                mesmo é feito com cada ingrediente, e os resultados de cada produto são somados.
              </P>

              <SubHeading>4. O que a tela mostra</SubHeading>
              <P>
                Dois cards, um para os <strong>Petiscos</strong> e outro para os <strong>Drinks</strong>. Cada card tem uma
                tabela com uma linha por produto e, no fim, uma linha de total do card. As colunas são: <strong>Produto</strong>, <strong>Vendidos</strong>,{" "}
                <strong>Receita</strong>, <strong>Custo estimado</strong>, <strong>Custo médio / un.</strong>,{" "}
                <strong>Resultado</strong> e <strong>Margem</strong>. Produtos sem ficha técnica trazem o aviso “sem ficha
                técnica”. Embaixo aparece o custo total de ingredientes do Bar no mês. Se algum valor ficou{" "}
                <strong>sem produto</strong> para receber (ingrediente comprado, mas que nenhum produto vendido no mês usa na
                ficha), a tela informa o valor “não atribuído a nenhum produto”.
              </P>

              <SubHeading>5. Os limites da estimativa</SubHeading>
              <List
                items={[
                  <>
                    O custo é <strong>o que foi gasto no mês dividido entre os produtos vendidos</strong>, e não o custo
                    exato de cada porção. Comprar muito de um ingrediente num mês e vender pouco faz o custo médio daquele mês
                    subir.
                  </>,
                  <>
                    Só entram <strong>ingredientes</strong>. Gás, gelo, mão de obra e outras despesas do bar não fazem parte
                    do custo mostrado aqui (elas aparecem no Resultado mensal).
                  </>,
                  <>
                    Sobras e perdas não são consideradas.
                  </>,
                  <>
                    A tela usa a <strong>ficha técnica atual</strong> para qualquer mês que você consultar. Se você mudar uma
                    receita, os meses antigos também passam a ser calculados com a receita nova.
                  </>,
                ]}
              />

              <SubHeading>6. Quando algo parece errado</SubHeading>
              <List
                items={[
                  <>
                    <strong>Um produto aparece sem custo:</strong> confira se ele tem ficha técnica e se as compras dos
                    ingredientes dele foram lançadas <strong>ligadas ao ingrediente</strong>.
                  </>,
                  <>
                    <strong>Uma compra de insumo foi lançada sem o ingrediente:</strong> o administrador abre o Relatório de
                    despesas, clica em <strong>Editar</strong> (até 30 dias depois do fim do mês) e escolhe o ingrediente.
                  </>,
                  <>
                    <strong>Item novo no cardápio:</strong> faça, nesta ordem: (1) cadastre os ingredientes novos em
                    Ingredientes de bar da piscina; (2) crie o item no Cardápio de bar da piscina, preenchendo a ficha técnica;
                    (3) ao lançar as próximas compras, ligue cada insumo ao ingrediente.
                  </>,
                  <>
                    <strong>O Resultado mensal não muda por causa disto:</strong> os custos de todas as compras continuam
                    entrando nele, de acordo com os centros de custo. A Rentabilidade apenas olha mais de perto os petiscos e
                    drinks.
                  </>,
                ]}
              />
            </div>
          </AccordionPanel>
        </AccordionItem>

        <AccordionItem value="indicadores">
          <AccordionTrigger>
            <span className="text-left">16. Como são calculados os indicadores (ADR, RevPAR, NetRevPAR e ocupação)?</span>
          </AccordionTrigger>
          <AccordionPanel>
            <div className="space-y-3">
              <P>
                A tela <strong>Indicadores</strong> (Módulo gerencial, só para o administrador) mostra, mês a
                mês, o desempenho da pousada com os dados da Stays. Tudo é contado por <strong>diária</strong>:
                cada diária pertence ao dia em que começa (o check-in conta, o check-out não). Uma reserva
                que atravessa a virada do mês dá a cada mês a sua parte das diárias e da receita — um check-out
                no dia 1º é diária do último dia do mês anterior, e um check-in no último dia do mês é diária
                desse dia. Reservas canceladas não entram em nada. A tela separa os <strong>meses fechados</strong>{" "}
                do <strong>mês corrente e dos seguintes</strong>, que ainda mudam com novas reservas.
              </P>
              <SubHeading>As fórmulas</SubHeading>
              <List
                items={[
                  <>
                    <strong>Diárias disponíveis</strong>: número de suítes × dias do mês. O número de suítes de cada mês é fixo na tela: 1 até
                    dezembro de 2024, 5 de janeiro a setembro de 2025, 7 de outubro a dezembro de 2025 e 11 a partir de janeiro de 2026.
                  </>,
                  <>
                    <strong>ADR</strong> (diária média): receita bruta de hospedagem ÷ diárias vendidas. Só
                    entram diárias com cobrança; as gratuitas ficam fora.
                  </>,
                  <>
                    <strong>RevPAR</strong> (receita por diária disponível): receita bruta ÷ diárias disponíveis.
                  </>,
                  <>
                    <strong>NetRevPAR</strong>: (receita bruta − comissões dos canais) ÷ diárias disponíveis.
                  </>,
                  <>
                    <strong>Ocupação comercial</strong>: diárias vendidas ÷ diárias disponíveis.
                  </>,
                  <>
                    <strong>Ocupação física</strong>: (vendidas + gratuitas + bloqueadas) ÷ (disponíveis −
                    manutenção).
                  </>,
                ]}
              />
              <P>
                A <strong>receita bruta</strong> é só a de hospedagem, diária a diária, antes das comissões e
                sem impostos ou taxas. A <strong>comissão</strong> de Booking, Airbnb e Decolar vem da própria
                Stays: ela informa, em cada reserva, o valor em reais cobrado pelo canal, e o sistema reparte esse valor entre
                as diárias. A <strong>Expedia</strong> e as <strong>reservas diretas</strong> não têm comissão: a diária da
                Expedia na Stays já vem líquida, porque a Expedia cobra a comissão do hóspede e não da pousada. A comissão só
                afeta o NetRevPAR. A tabela mostra, mês a mês, a receita de hospedagem, as comissões, o total
                de noites vendidas e o total de noites disponíveis usados nas contas.
              </P>
              <SubHeading>Onde o pedido original e o padrão da STR/CoStar diferem: duas colunas</SubHeading>
              <P>
                O pedido original descontava as noites bloqueadas e as de manutenção do total de diárias disponíveis. O padrão
                internacional da STR/CoStar <strong>não faz isso</strong>: a oferta é sempre todas as suítes × todos os dias do mês — uma
                suíte só sai da conta quando é retirada do inventário por um período longo (uma reforma, por exemplo). Como os dois
                critérios são úteis, a tela mostra <strong>as duas versões lado a lado</strong>, sempre rotuladas:
              </P>
              <List
                items={[
                  <>
                    <strong>RevPAR e NetRevPAR (STR)</strong>: divididos por todas as suítes × dias do mês. <strong>(PRD)</strong>:
                    divididos pelas diárias sem bloqueio nem manutenção (coluna “Disponíveis (PRD)”).
                  </>,
                  <>
                    <strong>Ocupação comercial (STR)</strong>: vendidas ÷ todas as diárias do mês. <strong>(PRD)</strong>: vendidas ÷
                    (diárias do mês − manutenção).
                  </>,
                  <>
                    <strong>ADR</strong> e <strong>Ocupação física</strong> não têm versão dupla: o ADR é igual nos dois critérios, e a
                    ocupação física só existe no pedido original (a STR não a define).
                  </>,
                ]}
              />
              <P>
                A STR também não conta cortesias (diárias gratuitas) como vendidas nem como receita, o que coincide com o pedido. As noites
                de bloqueio e de manutenção aparecem em colunas próprias, para você ver quanto pesaram.
              </P>
              <P>
                Os números ficam guardados no app e são atualizados a cada sincronização com a Stays (manual
                ou automática). Na primeira abertura a tela importa todo o histórico, o que leva alguns
                instantes; o botão “Atualizar histórico completo” refaz essa importação quando necessário.
              </P>
            </div>
          </AccordionPanel>
        </AccordionItem>

        <AccordionItem value="tradutor">
          <AccordionTrigger>
            <span className="text-left">17. Como funciona o tradutor de voz para hóspedes estrangeiros?</span>
          </AccordionTrigger>
          <AccordionPanel>
            <div className="space-y-3">
              <P>
                O item <strong>Tradutor</strong> do menu da camareira e do gerente ajuda a atender hóspedes que falam
                inglês, espanhol, francês, italiano ou alemão. A tela é de propósito muito simples, com dois botões grandes:
                <strong> EU FALO</strong> (verde) e <strong>HÓSPEDE FALA</strong> (azul).
              </P>
              <List
                items={[
                  <>
                    <strong>Começar:</strong> toque em HÓSPEDE FALA. O aparelho diz, em inglês, “Please speak in English or in
                    your own language” e já fica ouvindo. O sistema descobre sozinho o idioma do hóspede; ninguém precisa
                    escolher idioma nem bandeira.
                  </>,
                  <>
                    <strong>Falar:</strong> toque no botão, fale com calma e, quando terminar, toque no botão vermelho
                    (TERMINAR). Pausas no meio da fala não cortam nada; se esquecer de terminar, o sistema encerra depois de uns
                    8 segundos de silêncio.
                  </>,
                  <>
                    <strong>Ouvir:</strong> a tradução é falada em voz alta; nada aparece escrito na tela. O botão REPETIR
                    toca de novo a última tradução e NOVA CONVERSA zera o idioma para atender outro hóspede.
                  </>,
                  <>
                    <strong>Se não entender:</strong> o aparelho avisa por voz (“Não entendi. Pode repetir, por favor?”). Isso
                    acontece com barulho forte ou com um idioma fora dos cinco.
                  </>,
                ]}
              />
              <P>
                O português da camareira pode ser regional, com erros de concordância e gírias: uma IA interpreta a intenção e
                traduz de forma educada e simples. A voz é reconhecida pelo Google e a tradução é feita pelo Claude. O áudio
                não é guardado no sistema; só fica o registro de uso (quem usou e quando), para limitar a 150 falas por pessoa
                por dia e acompanhar o custo, que é de poucos centavos por fala. O gerente e o administrador têm um aviso
                discreto “Ver o que foi entendido” para conferir a qualidade.
              </P>
            </div>
          </AccordionPanel>
        </AccordionItem>
        <AccordionItem value="escala-trabalho">
          <AccordionTrigger>
            <span className="text-left">18. Como funciona a Escala de Trabalho das camareiras?</span>
          </AccordionTrigger>
          <AccordionPanel>
            <div className="space-y-3">
              <P>
                A <strong>Escala de Trabalho</strong> mostra, sempre, as próximas 4 semanas: em que serviço cada camareira
                trabalha em cada dia, com o horário de chegada e de saída, e as folgas. A camareira vê a escala (só leitura)
                no último item do menu dela. O administrador e o gerente operacional editam em Módulo operacional → Escala de
                camareiras, logo abaixo de Comissões das camareiras. O que um edita aparece sozinho na tela do outro (a tela se
                atualiza a cada 20 segundos).
              </P>
              <SubHeading>Jornada 5x2 (a partir de 16/12/2026)</SubHeading>
              <P>
                Cada camareira trabalha 5 dias e folga 2 por semana (semana de segunda a domingo; a primeira, de 16/12 a
                20/12/2026, é menor). Até 15/12/2027 a jornada é de 8h24 por dia (42 horas por semana); a partir de 16/12/2027,
                8 horas por dia (40 horas). A saída de cada serviço é sempre a chegada + a jornada do dia + 1 hora de almoço.
                Até 15/12/2026 vale a regra anterior (6x1), com o serviço de cada semana cadastrado à mão e uma folga fixa por
                semana (Josivete na segunda, Viviane na terça, Regiane na quarta, Neiva na quinta, Karolina na sexta e Geovana
                no sábado, esta a partir de 30/11/2026); na semana em que o grupo dela folga no domingo, a camareira folga
                também no domingo. As substituições seguem as mesmas regras da jornada nova. A semana de 07/12 a 15/12 tem
                9 dias, por isso a linha de folgas dela mostra a data de cada folga.
              </P>
              <SubHeading>Posições e folgas (a partir de 21/12/2026)</SubHeading>
              <P>
                Cada camareira ocupa uma <strong>posição</strong> com o nome do dia da folga fixa dela: camareira da segunda,
                da terça, da quarta, da quinta, da sexta e do sábado. A escala mostra o nome de quem ocupa cada posição. As
                folgas são da posição e não podem ser mudadas. Os grupos A e B revezam o domingo (lei: domingo de folga ao
                menos a cada 15 dias): na semana em que o grupo folga no domingo, a camareira folga no domingo e no dia fixo;
                na outra semana, no dia fixo e numa segunda folga:
              </P>
              <ul className="ml-5 list-disc space-y-1 text-sm text-muted-foreground">
                <li>Camareira da segunda (grupo B): segunda + domingo; na outra semana, segunda + quarta.</li>
                <li>Camareira da terça (grupo A): terça + domingo; na outra semana, terça + quarta.</li>
                <li>Camareira da quarta (grupo A): quarta + domingo; na outra semana, quarta + quinta.</li>
                <li>Camareira da quinta (grupo B): quinta + domingo; na outra semana, quinta + terça.</li>
                <li>Camareira da sexta (grupo B): sexta + domingo; na outra semana, sexta + quinta.</li>
                <li>Camareira do sábado (grupo A): sábado + domingo; na outra semana, sábado + terça.</li>
              </ul>
              <P>
                Com as 6 posições ocupadas, folgam 1 camareira na segunda, na sexta e no sábado, 2 na terça, na quarta e na
                quinta, e 3 no domingo. Ninguém folga mais de 2 dias seguidos nem trabalha mais de 6 dias seguidos. Exceção: na
                semana do Carnaval o sistema leva folgas de segunda a quarta para quinta a sábado, para ter 5 camareiras na
                segunda, terça e Quarta de Cinzas; nessa semana a sexta e o sábado podem ficar com 2 de folga.
              </P>
              <SubHeading>Quem ocupa cada posição (tela Usuários)</SubHeading>
              <P>
                A posição é escolhida na tela <strong>Usuários</strong>, ao cadastrar ou editar uma camareira (campo
                “Posição na escala de trabalho”). Só aparecem as posições livres. A partir da 7ª camareira, com as 6 posições
                ocupadas, aparece a “segunda camareira” de cada dia (por exemplo, segunda camareira da segunda), com as mesmas
                folgas e o mesmo domingo da primeira. A conta de teste “admin-camareira” nunca entra na escala.
              </P>
              <P>
                Camareira nova entra na escala no dia do cadastro. Trocar a posição de quem já está na escala vale a partir da
                próxima segunda-feira. Camareira desativada ou excluída trabalha no dia e sai da escala a partir do dia seguinte
                (o histórico fica guardado); a posição dela fica livre. Se ela era a primeira de um dia e havia a segunda
                camareira daquele dia, a segunda passa a ser a primeira. Posição sem ninguém aparece como “vaga”, e o serviço
                dela é coberto pelas outras.
              </P>
              <SubHeading>Atualizar escala para as camareiras</SubHeading>
              <P>
                As camareiras só veem as mudanças depois que o administrador ou o gerente apertam o botão
                <strong> “Atualizar escala para as camareiras”</strong>, no topo da tela Escala de camareiras. Isso vale para
                mudanças de cadastro (tela Usuários), nos tipos de serviço e para as edições à mão. Enquanto o botão não é
                apertado, o administrador e o gerente já veem a escala nova com o aviso “Escala pendente de atualização”, e as
                camareiras continuam vendo a anterior. A semana nova que o sistema cria toda semana aparece sozinha para elas
                quando não há outra mudança pendente.
              </P>
              <SubHeading>Rodízio dos serviços</SubHeading>
              <P>
                Os tipos de serviço ficam numa lista em ordem de importância (1 é o mais importante). Cada camareira fica uma
                semana inteira num serviço e, na semana seguinte, vai para outro, até passar por todos antes de repetir. Com mais
                camareiras que serviços, as que sobram ficam no último (Ajuda geral, que o gerente usa conforme a necessidade do
                dia). Nos dias com menos camareiras que serviços, só os primeiros da lista são feitos: com 3 camareiras, os 3
                primeiros; com 4, os 4 primeiros.
              </P>
              <SubHeading>Substituição nas folgas</SubHeading>
              <P>
                Quando a camareira de um serviço que precisa ser feito no dia está de folga, quem cobre é uma camareira de um
                serviço que não será feito naquele dia (a de menor importância). Se houver mais de uma, vale, nesta ordem: a que
                não teve aquele mesmo serviço na semana anterior nem terá na seguinte; a que fez menos substituições no mês; a de
                serviço menos importante. A substituição aparece marcada na escala, usa o horário do serviço coberto e não conta
                para o rodízio.
              </P>
              <SubHeading>Editar</SubHeading>
              <P>
                O card “Camareiras e folgas fixas” é só informativo: mostra cada posição, quem a ocupa e as regras dela. A
                lista de tipos de serviço continua editável (adicionar, editar nome, descrição e horário de chegada, mudar a
                ordem e excluir). Na escala, toque num dia para trocar o serviço ou dar folga; nas semanas que ainda não
                começaram, dá para trocar o serviço da semana de uma camareira. A edição à mão pode quebrar as regras das
                posições, mas não a lei: o sistema recusa a mudança se a camareira ficar com menos de 2 folgas na semana,
                trabalhar mais de 6 dias seguidos ou trabalhar dois domingos seguidos. Para trocar uma folga de dia, dê primeiro
                a folga no dia novo e depois tire a do dia antigo. O que foi editado à mão ganha um cadeado e fica em amarelo (o mesmo amarelo das mesas editadas; só o
                administrador e o gerente veem o amarelo) e é preservado pela Sincronização Parcial; a Sincronização Total recalcula tudo de hoje em diante. Toda edição
                recalcula o rodízio dali em diante, sem nunca mudar o passado. O botão “Recalcular escala” faz o mesmo que a
                Sincronização Parcial, só para a escala. A escala também é recalculada todos os dias, de madrugada.
              </P>
              <P>
                Todo o histórico da escala, desde a primeira semana cadastrada, fica guardado: no Histórico, escolha o período
                e veja a escala de cada dia (e, antes de 16/12/2026, o serviço de cada camareira na semana).
              </P>
            </div>
          </AccordionPanel>
        </AccordionItem>
        <AccordionItem value="escala-manutencao">
          <AccordionTrigger>
            <span className="text-left">19. Como funciona a Escala dos funcionários de manutenção?</span>
          </AccordionTrigger>
          <AccordionPanel>
            <div className="space-y-3">
              <P>
                A escala da manutenção mostra as próximas 4 semanas: em que dias cada funcionário trabalha (chegada às 07:00,
                8h24 de trabalho e 1 hora de almoço) e as folgas, com a lista de folgas abaixo de cada semana. O administrador e
                o gerente operacional editam em Módulo operacional → <strong>Escala de funcionários de manutenção</strong>, logo
                abaixo de Escala de camareiras. O funcionário de manutenção vê a escala (só leitura) no menu dele, em
                “Escala de trabalho”. As camareiras não veem esta escala.
              </P>
              <SubHeading>Folgas (jornada 5x2)</SubHeading>
              <P>
                Cada funcionário ocupa uma posição (“Funcionário de manutenção 1”, “2” etc.) com 2 folgas fixas por semana
                (semana de segunda a domingo). Uma vez por mês ele folga no domingo; nessa semana folga no domingo e numa das
                folgas fixas, e trabalha na outra. As posições iniciais:
              </P>
              <ul className="ml-5 list-disc space-y-1 text-sm text-muted-foreground">
                <li>Funcionário de manutenção 1: folga terça e quarta; na semana do domingo, quarta e domingo (3º domingo do mês).</li>
                <li>Funcionário de manutenção 2: folga quinta e sexta; na semana do domingo, quinta e domingo (2º domingo do mês).</li>
              </ul>
              <P>
                As folgas de domingo começam em janeiro de 2027 (10/01 para o funcionário 2 e 17/01 para o funcionário 1). Dois
                funcionários nunca folgam no mesmo domingo. Domingo de feriado ou de Carnaval nunca é folga: quem folgaria no 1º
                ou 2º domingo passa para o domingo anterior, e quem folgaria no 3º ou 4º, para o seguinte, sem cair no domingo de
                um colega. Assim ninguém fica mais de 6 domingos seguidos sem folga (a lei pede folga no domingo ao menos 1 vez a
                cada 7 semanas) nem trabalha mais de 6 dias seguidos.
              </P>
              <SubHeading>Posições e usuários</SubHeading>
              <P>
                No card “Funcionários de manutenção e folgas fixas” dá para adicionar uma posição nova (escolhendo as 2 folgas
                fixas, a que fica na semana do domingo e o domingo do mês), mudar as folgas de uma posição ou excluir uma
                posição vaga. O sistema recusa folgas que fariam o funcionário trabalhar mais de 6 dias seguidos e um domingo do
                mês que já é de outro funcionário (por isso cabem até 4 posições). Quem ocupa cada posição é escolhido na tela
                <strong> Usuários</strong>, ao cadastrar ou editar um funcionário de manutenção (campo “Posição na escala de
                manutenção”; só aparecem as posições livres). Funcionário desativado ou excluído deixa a posição vaga; posição
                sem ninguém aparece como “vaga”.
              </P>
              <SubHeading>Editar e atualizar</SubHeading>
              <P>
                Toque num dia para dar ou tirar uma folga (inclusive no domingo). O sistema recusa a mudança se o funcionário
                ficar com menos de 2 folgas na semana, trabalhar mais de 6 dias seguidos ou mais de 6 domingos seguidos; para
                trocar uma folga de dia, dê primeiro a folga no dia novo e depois tire a do dia antigo. O que foi editado à mão
                ganha um cadeado e fica em amarelo. O botão “Atualizar escala (preserva edições)” recalcula sem mexer no que foi
                editado; “Atualizar escala (desfaz edições)” recalcula tudo pela regra, de hoje em diante. A Sincronização
                Parcial e a diária de madrugada preservam as edições; a Total as desfaz. O passado nunca muda.
              </P>
              <P>
                Os funcionários só veem as mudanças depois do botão <strong>“Atualizar escala para os funcionários de
                manutenção”</strong>, no topo da tela; até lá, a tela mostra o aviso “Escala pendente de atualização”. A semana
                nova que o sistema cria toda semana aparece sozinha para eles quando não há outra mudança pendente.
              </P>
            </div>
          </AccordionPanel>
        </AccordionItem>
        <AccordionItem value="gestao-hospedagem">
          <AccordionTrigger>
            <span className="text-left">20. Como funciona a área Hospedagem do menu Gestão?</span>
          </AccordionTrigger>
          <AccordionPanel>
            <div className="space-y-3">
              <P>
                O menu <strong>Gestão</strong> tem três áreas: Hospedagem, Financeiro e Fiscal (explicadas nesta pergunta e nas perguntas 21 e 22). A área <strong>Hospedagem</strong> reúne as telas Reservas, Mapa de reservas, Recepção, Clientes, Consumo e Lotes. Abaixo, cada assunto explica para que a tela serve, de onde vêm as informações, o que o sistema faz com elas e para onde elas vão. O módulo de Gestão foi construído por outro desenvolvedor; esta explicação descreve como ele funciona em dezembro de 2026.
              </P>

              <SubHeading>O que é o módulo de Gestão e quem pode entrar nele?</SubHeading>
              <P>
                O módulo de Gestão é a parte do aplicativo que cuida do lado comercial e administrativo das
                estadias: acompanhar cada reserva do começo ao fim, saber quanto cada uma vale, quanto já
                entrou de dinheiro, organizar os repasses das agências de viagem online (Booking, Airbnb,
                Expedia, Decolar — chamadas aqui de <strong>OTAs</strong>) e emitir as notas fiscais. Ele
                aparece no menu como <strong>Gestão</strong>, dividido em três grupos: Hospedagem,
                Financeiro e Fiscal.
              </P>
              <P><strong>Quem entra</strong></P>
              <P>
                Só entra quem está logado no aplicativo como <strong>administrador ativo</strong>. Não há
                senha separada: o módulo confere a sessão do aplicativo principal. Por segurança, essa
                conferência é refeita a cada 15 minutos e também na hora, se alguém sair do aplicativo ou
                se outra pessoa entrar no mesmo navegador. Um administrador desativado perde o acesso em
                no máximo 15 minutos. Camareiras, manutenção e gerente operacional não veem o módulo.
              </P>
              <P><strong>Onde os dados ficam guardados</strong></P>
              <P>
                O módulo guarda o que é dele (cobranças, entradas de dinheiro, lotes, notas emitidas,
                cadastro de clientes, fichas de hóspedes) numa &quot;gaveta&quot; separada do banco de dados,
                que só o servidor do aplicativo consegue abrir — nenhum navegador lê essa gaveta
                diretamente. O conteúdo das notas fiscais e das fichas de hóspedes fica, além disso,
                guardado de forma cifrada (embaralhado com uma chave que só o servidor conhece).
              </P>
              <P><strong>Liga e desliga</strong></P>
              <P>
                O módulo inteiro depende de uma chave no servidor. Desligada, o item Gestão some do menu e
                as tarefas automáticas dele param, sem afetar nada do restante do aplicativo.
              </P>

              <SubHeading>Como o módulo de Gestão conversa com o resto do aplicativo e com a Stays?</SubHeading>
              <P>
                O módulo de Gestão é um <strong>leitor</strong> do restante do aplicativo: ele consulta
                informações que já existem, mas não altera nada fora da própria gaveta. As ligações são:
              </P>
              <List
                items={[
                  <>
                    <strong>Stays</strong> (sistema de reservas): é a única fonte das reservas, suítes,
                    hóspedes, valores, extras e pagamentos informados. O módulo usa a mesma chave de acesso
                    da sincronização do aplicativo principal e só lê: nada é escrito na Stays. Quando a
                    Stays avisa que recebeu chamadas demais, o módulo espera mais tempo antes de tentar de
                    novo, para não atrapalhar a sincronização do Planejamento diário.
                  </>,
                  <>
                    <strong>Consumo de bar e frigobar</strong> (telas &quot;Consumo por suítes&quot; das
                    camareiras e &quot;Consumo total por suíte&quot; do admin): o módulo lê diretamente do
                    banco as contas de consumo, os itens de frigobar, as comandas do bar e os pagamentos
                    registrados pelas camareiras. Ele não muda nenhuma conta — uma exclusão feita na tela
                    Consumo da Gestão vale só dentro da Gestão.
                  </>,
                  <>
                    <strong>Cardápio do bar e do frigobar</strong>: os produtos cadastrados em Listas
                    operacionais são usados para corrigir consumo numa reserva e para montar a nota fiscal
                    de consumo.
                  </>,
                  <>
                    <strong>Compras</strong> (Módulo gerencial): a tela Fiscal &gt; Notas recebidas lê os
                    cupons fiscais de compras que foram lançados em Compras (ver pergunta 22).
                  </>,
                ]}
              />
              <P>
                O caminho contrário não existe: o <strong>Resultado mensal</strong>, as{" "}
                <strong>Contas recorrentes a pagar</strong>, o Relatório de despesas e os demais relatórios
                do Módulo gerencial <strong>não</strong> leem nada da Gestão. Por isso, um recebimento
                registrado na Gestão não aparece no Resultado mensal, e uma despesa lançada no Módulo
                gerencial não aparece no Relatório financeiro da Gestão.
              </P>
              <P><strong>Tarefas automáticas (horário de Brasília)</strong></P>
              <List
                items={[
                  <>
                    <strong>03:00</strong> — busca das notas fiscais recebidas (compras, fretes e serviços)
                    nos sistemas do governo. Pode também rodar de hora em hora, se o agendador do banco
                    estiver ligado.
                  </>,
                  <>
                    <strong>03:15</strong> — leitura das contas de consumo e associação automática às
                    reservas.
                  </>,
                  <>
                    <strong>03:30</strong> — montagem automática dos lotes das OTAs e leitura dos
                    pagamentos informados pela Stays.
                  </>,
                  <>
                    <strong>06:00</strong> — sincronização do aplicativo principal com a Stays (Planejamento
                    diário, Chegadas &amp; saídas, Mesas do café), que não pertence à Gestão mas usa a mesma
                    Stays.
                  </>,
                ]}
              />

              <SubHeading>Para que serve a tela Reservas?</SubHeading>
              <P>
                É a lista de todas as estadias, uma por cartão, com o essencial de cada uma: hóspede
                principal, suíte, datas, número de diárias, diária média, canal de venda e um resumo de
                dinheiro (total da estadia, recebido em conta, falta receber e líquido previsto). No topo
                ficam os totais do recorte escolhido (reservas no período, hospedadas hoje, acomodações
                cadastradas).
              </P>
              <P><strong>Filtros e selos</strong></P>
              <P>
                Dá para buscar por código ou nome do hóspede, filtrar por canal, suíte, período, estágio
                da estadia (antes da chegada, hospedado, depois da saída) e por pendência: &quot;falta
                receber ou conferir valor&quot;, &quot;nota de hospedagem ou consumo a emitir&quot;, &quot;conta
                do aplicativo ainda não paga&quot; ou &quot;tudo quitado e com nota&quot;. Cada cartão mostra
                selos coloridos da situação: recebimento (completo, parcial, sem recebimento), extrato do
                banco (ligado ou não), nota de hospedagem e nota de consumo.
              </P>
              <List
                items={[
                  <><strong>De onde vêm os dados:</strong> Reservas, suítes e hóspedes vêm da Stays (consulta feita na hora, com uma cópia de
                    segurança guardada para quando a Stays não responde). Os valores recebidos, os lotes e
                    as notas vêm da gaveta da própria Gestão.</>,
                  <><strong>O que o sistema faz com eles:</strong> Junta as duas coisas, retira repetições pelo código da reserva, calcula o que falta
                    receber e a situação das notas. Quando alguma informação não chega, a tela mostra
                    &quot;não informado&quot; ou &quot;indisponível&quot; — nunca inventa um número nem mostra zero
                    no lugar de um dado ausente.</>,
                  <><strong>Para onde vão:</strong> Apenas a tela. Clicar num cartão abre a ficha da reserva.</>,
                ]}
              />

              <SubHeading>O que tem dentro da ficha de uma reserva?</SubHeading>
              <P>A ficha (o &quot;dossiê&quot; da reserva) é dividida em seções:</P>
              <List
                items={[
                  <>
                    <strong>Hóspedes e acomodação</strong>: titular, acompanhantes, contatos, suíte,
                    capacidade, adultos/crianças/bebês e o período. Aqui também ficam as fichas enviadas
                    pelo próprio hóspede (ver o assunto Clientes, mais abaixo).
                  </>,
                  <>
                    <strong>Hospedagem, extras e consumo</strong>: a composição do valor. A hospedagem e os
                    extras vêm da Stays; os <strong>extras</strong> somam com a hospedagem e saem na mesma
                    nota de hospedagem. O <strong>consumo</strong> de bar e frigobar fica num grupo
                    separado, porque é recebido diretamente pela pousada e sai em nota de consumo própria.
                  </>,
                  <>
                    <strong>Pagamentos e entradas</strong>: os pagamentos que a Stays informa (apenas
                    informação) e as entradas de dinheiro de verdade registradas no Financeiro. Só as
                    entradas de verdade quitam a reserva.
                  </>,
                  <>
                    <strong>Notas fiscais</strong>: dois cartões lado a lado, nota de hospedagem e nota de
                    consumo, com a situação e os botões de emitir, ver PDF e cancelar (ver pergunta 22).
                  </>,
                  <>
                    <strong>Histórico</strong>: tudo o que foi criado, alterado ou ligado no financeiro da
                    reserva, com data e autor.
                  </>,
                ]}
              />
              <P><strong>Correções feitas na ficha</strong></P>
              <P>
                O administrador pode acrescentar um extra, um desconto (valor negativo) ou um consumo, e
                corrigir valores da hospedagem. Toda alteração pede o motivo e a data de competência, fica
                no histórico e vale só dentro da Gestão — a Stays continua como estava. Se depois a Stays
                mudar o valor da reserva, a ficha avisa (&quot;A Stays mudou após seu ajuste&quot;) e mantém
                os valores corrigidos até alguém conferir. Consumo corrigido à mão precisa usar produtos do
                cardápio; sem eles, a nota de consumo não pode ser emitida.
              </P>
              <P><strong>Comissão e lote</strong></P>
              <P>
                Em reservas de OTA, a ficha mostra a &quot;memória dos valores&quot;: hospedagem, comissão da
                OTA, repasse líquido e o total previsto em conta. A comissão sugerida vem da Stays e pode
                ser editada. Daqui também dá para colocar a hospedagem num lote de repasse (ver o assunto Lotes, mais abaixo).
              </P>
              <P><strong>Link da ficha do hóspede</strong></P>
              <P>
                No topo da ficha fica o botão para gerar o link que o hóspede usa para preencher os próprios
                dados (ver o assunto Clientes, mais abaixo).
              </P>

              <SubHeading>Como ler o Mapa de reservas?</SubHeading>
              <P>
                É uma grade com as suítes nas linhas e os dias nas colunas. Cada reserva é uma barra do dia
                de chegada ao dia de saída. A coluna das suítes fica parada enquanto você desliza para ver
                os próximos dias. No topo aparecem os números de hoje: ocupação, entradas, saídas e
                hóspedes hospedados.
              </P>
              <List
                items={[
                  <>Tocar uma vez na barra abre um resumo (total, previsto em conta, recebido e falta receber); tocar de novo abre a ficha.</>,
                  <>Pontinhos na barra mostram a situação das notas fiscais (hospedagem e consumo), explicados na legenda. Um contorno pede conferência (valor diferente ou nota de teste).</>,
                  <>A tela se atualiza sozinha a cada 60 segundos.</>,
                  <>Reservas cuja suíte não foi reconhecida aparecem numa lista à parte, abaixo da grade.</>,
                ]}
              />
              <List
                items={[
                  <><strong>De onde vêm os dados:</strong> Stays (suítes e reservas) e a gaveta da Gestão (valores recebidos e notas).</>,
                  <><strong>O que o sistema faz com eles:</strong> Posiciona cada reserva na grade e calcula os números do dia.</>,
                  <><strong>Para onde vão:</strong> Apenas a tela.</>,
                ]}
              />

              <SubHeading>O que mostra a tela Recepção?</SubHeading>
              <P>
                É a &quot;escala do dia&quot; para quem recebe e despede hóspedes, já com os valores à vista.
                Escolhendo um dia, a tela separa as reservas em três listas — <strong>chegadas</strong>,{" "}
                <strong>saídas</strong> e <strong>estadias que continuam</strong> — e mostra a ocupação da
                noite, quantas suítes ficam disponíveis, hóspedes previstos, recebimentos diretos pendentes
                e o que precisa ser conferido. Abaixo, &quot;O que vem pela frente&quot; projeta os próximos 14
                dias.
              </P>
              <P>
                Em cada reserva a tela distingue três coisas que costumam ser confundidas: o{" "}
                <strong>total da estadia</strong>, o <strong>pagamento informado pela Stays</strong> (o
                hóspede pode ter pago à OTA, e o repasse para a pousada é separado) e o que foi{" "}
                <strong>recebido em conta</strong> de verdade. Também mostra a comissão da OTA.
              </P>
              <P>
                Se a Stays não responder, a tela não monta uma escala parcial: ela avisa e pede para
                atualizar mais tarde.
              </P>
              <List
                items={[
                  <><strong>De onde vêm os dados:</strong> Stays e a gaveta da Gestão.</>,
                  <><strong>O que o sistema faz com eles:</strong> Classifica cada reserva pelo dia escolhido e soma os números.</>,
                  <><strong>Para onde vão:</strong> Apenas a tela.</>,
                ]}
              />

              <SubHeading>Como funcionam os Clientes e a ficha do hóspede?</SubHeading>
              <P><strong>Cadastro de clientes</strong></P>
              <P>
                Reúne os titulares e acompanhantes das reservas e as pessoas ou empresas que receberam
                notas fiscais. Cada cliente tem uma página com as estadias (mais recente primeiro), as
                fichas que enviou e as notas emitidas com o CPF/CNPJ dele, com o total.
              </P>
              <List
                items={[
                  <>
                    <strong>Importar clientes</strong>: lê as reservas da Stays dos últimos 3 anos (ou só
                    dos últimos 2 meses, para atualizar) e as próximas chegadas, mais quem já recebeu nota.
                    Ninguém é duplicado. Se parar no meio, dá para continuar de onde parou.
                  </>,
                  <>Depois da importação, os clientes entram sozinhos ao abrir uma reserva e ao emitir uma nota.</>,
                  <>
                    O administrador pode corrigir o cadastro (só o nome é obrigatório). Uma correção feita à
                    mão <strong>nunca</strong> é trocada pela Stays e vale para as próximas notas.
                  </>,
                ]}
              />
              <P><strong>Ficha do hóspede (link)</strong></P>
              <P>
                Na ficha da reserva, o botão <strong>Gerar link</strong> cria um endereço curto (no domínio
                ficha.vilacorada.com.br) para enviar ao hóspede. Por ele, o hóspede preenche os próprios
                dados, pode anexar um documento e diz em nome de quem quer as notas fiscais (ele mesmo,
                outra pessoa ou uma empresa). O que ele envia aparece na ficha da reserva e na página do
                cliente; a equipe confere, corrige o cadastro se precisar e marca como conferida. Gerar um
                novo link invalida o anterior.
              </P>
              <List
                items={[
                  <><strong>De onde vêm os dados:</strong> Stays (hóspedes das reservas), notas já emitidas e o próprio hóspede, pelo link.</>,
                  <><strong>O que o sistema faz com eles:</strong> Junta tudo num cadastro único por documento. A ficha e o documento anexado ficam
                    guardados de forma cifrada e presos à reserva (uma ficha copiada para outra reserva não
                    abre).</>,
                  <><strong>Para onde vão:</strong> O cadastro é usado para preencher quem recebe a nota fiscal. O CPF{" "}
                    <strong>nunca</strong> é enviado a nenhum serviço de fora; o CNPJ, por ser dado público
                    de empresa, é consultado na base da Receita Federal (ver pergunta 22, assunto sobre os sistemas externos).</>,
                ]}
              />

              <SubHeading>Como o consumo de bar e frigobar chega à Gestão (tela Consumo)?</SubHeading>
              <P>
                A tela Consumo é a ponte entre as contas que as camareiras controlam no aplicativo e as
                reservas da Gestão. Ela lista cada conta de frigobar e bar da piscina, com total, taxa de
                serviço, itens, situação e a reserva associada.
              </P>
              <P><strong>O caminho de uma conta</strong></P>
              <List
                items={[
                  <>
                    <strong>Leitura</strong>: a Gestão lê as contas direto do banco do aplicativo (a cada 60
                    segundos com a tela aberta e todo dia às 03:15). Só lê; nunca grava nas contas.
                  </>,
                  <>
                    <strong>Associação automática</strong>: quando a conta traz o código da reserva da Stays
                    e a suíte confere, ela é ligada sozinha à reserva. Sem essa certeza (código ausente,
                    suíte diferente), a conta fica em &quot;Pendentes de associação&quot; para alguém escolher a
                    reserva — o sistema não adivinha pelo número da suíte.
                  </>,
                  <>
                    <strong>Cobrança</strong>: enquanto a conta está aberta, nada é cobrado (ela ainda pode
                    mudar). Quando a camareira fecha a conta, nasce uma cobrança de consumo na reserva.
                  </>,
                  <>
                    <strong>Recebimento</strong>: quando a camareira marca a conta como paga, a Gestão
                    registra a entrada de dinheiro na reserva, com a data e a forma de pagamento informadas
                    (Pix, cartão, dinheiro…). Isso não concilia com o banco: a conferência é feita depois,
                    na Conciliação bancária.
                  </>,
                  <>
                    <strong>Mudança depois da conferência</strong>: se a conta mudar no aplicativo depois de
                    já ter virado cobrança, a tela avisa para comparar os itens antes de atualizar.
                  </>,
                ]}
              />
              <P><strong>Abas e alertas</strong></P>
              <P>
                As contas ficam separadas em Abertas, Pendentes de associação, Finalizadas (associadas, ou
                fechadas sem valor) e Excluídos (retiradas só da Gestão; o aplicativo de origem continua
                intacto e dá para restaurar). No topo, o alerta <strong>Contas abertas depois do
                check-out</strong> lista contas sem pagamento de hóspedes que já saíram, com atalho para a
                reserva.
              </P>
              <List
                items={[
                  <><strong>De onde vêm os dados:</strong> Contas de consumo do aplicativo das camareiras (frigobar, comandas do bar e pagamento).</>,
                  <><strong>O que o sistema faz com eles:</strong> Monta a conta com as mesmas regras de cálculo do aplicativo (inclusive a taxa de serviço
                    de 10% do bar), associa à reserva e cria a cobrança e o recebimento.</>,
                  <><strong>Para onde vão:</strong> Cobrança e entrada de dinheiro na reserva (pergunta 21) e nota fiscal de consumo
                    (pergunta 22).</>,
                ]}
              />

              <SubHeading>O que são os Lotes e como funcionam os repasses das OTAs?</SubHeading>
              <P>
                Quando o hóspede reserva por uma OTA, normalmente paga à OTA, e a OTA depois deposita para a
                pousada o valor da hospedagem <strong>menos a comissão</strong>, juntando várias reservas
                num só depósito. O <strong>lote</strong> representa esse depósito: reúne as hospedagens de
                uma mesma OTA (até 50 por lote), mostra a hospedagem bruta, a comissão, o líquido a receber
                e a data de vencimento.
              </P>
              <List
                items={[
                  <>
                    <strong>Só a hospedagem</strong> entra no lote. Extras e consumo são recebidos
                    diretamente pela pousada e ficam fora.
                  </>,
                  <>
                    <strong>Agrupamento automático</strong>: todo dia às 03:30 (e ao abrir a tela) o
                    sistema coloca as reservas elegíveis de cada OTA num lote aberto. Uma reserva retirada
                    de um lote à mão nunca volta sozinha. Reserva cancelada na Stays sem nenhum pagamento sai
                    do lote aberto; cancelada com pagamento (multa, tarifa não reembolsável) continua, porque
                    a OTA repassa.
                  </>,
                  <>
                    <strong>Comissão</strong>: a sugestão vem da Stays e pode ser editada reserva a reserva.
                    Na <strong>Expedia</strong> é diferente: a Stays já traz o valor líquido que cai na conta;
                    informa-se só a comissão e o sistema calcula a hospedagem e o ISS (hospedagem − comissão
                    + ISS = líquido).
                  </>,
                  <>
                    <strong>Registrar recebimento</strong>: quando o depósito chega, informa-se a data e a
                    conta; o sistema cria <strong>uma única</strong> entrada de dinheiro no valor do lote e a
                    distribui pelas reservas. &quot;Desfazer baixa&quot; volta o lote para aberto, preservando o
                    histórico.
                  </>,
                  <>
                    <strong>Baixa automática pela Stays</strong>: a mesma tarefa das 03:30 lê os pagamentos
                    registrados na Stays e pode dar baixa nos lotes pagos e lançar as entradas diretas na
                    Conta Principal. Isso só grava de verdade se a trava do servidor estiver ligada; senão,
                    apenas simula e mostra o que faria. O botão &quot;Conferir pagamentos da Stays&quot; faz a
                    mesma conferência sob demanda.
                  </>,
                ]}
              />
              <List
                items={[
                  <><strong>De onde vêm os dados:</strong> Reservas, comissões e pagamentos registrados na Stays; contas financeiras da Gestão.</>,
                  <><strong>O que o sistema faz com eles:</strong> Agrupa as hospedagens por OTA, calcula o líquido e, na baixa, cria a entrada de dinheiro.</>,
                  <><strong>Para onde vão:</strong> Entrada financeira (Financeiro &gt; Transações), que depois é conferida com o extrato do
                    banco na Conciliação bancária. A nota de hospedagem continua pelo valor bruto (ver pergunta 22, assunto sobre o valor da nota de hospedagem).</>,
                ]}
              />
            </div>
          </AccordionPanel>
        </AccordionItem>
        <AccordionItem value="gestao-financeiro">
          <AccordionTrigger>
            <span className="text-left">21. Como funciona a área Financeiro do menu Gestão?</span>
          </AccordionTrigger>
          <AccordionPanel>
            <div className="space-y-3">
              <P>
                A área <strong>Financeiro</strong> do menu Gestão tem as telas Contas, Transações, Conciliação bancária e Relatório financeiro. Ela trata do dinheiro das <strong>estadias</strong> (hospedagem, extras e consumo). As compras e despesas da pousada continuam no Módulo gerencial, que é outro controle (ver o assunto &quot;Qual a diferença entre o Financeiro da Gestão e o Módulo gerencial?&quot;, abaixo).
              </P>

              <SubHeading>Qual é a ideia central do Financeiro da Gestão?</SubHeading>
              <P>
                Separar quatro coisas que parecem iguais, mas não são, e só considerar uma reserva quitada
                quando o dinheiro de fato entrou:
              </P>
              <List
                items={[
                  <>
                    <strong>O que foi cobrado</strong>: a composição da reserva (hospedagem + extras +
                    consumo), vinda da Stays e das correções feitas na ficha.
                  </>,
                  <>
                    <strong>O que foi informado</strong>: os pagamentos que a Stays registra. São só
                    informação — por exemplo, o hóspede pagou à Booking, mas a Booking ainda não repassou
                    nada à pousada. Nunca quitam a reserva sozinhos.
                  </>,
                  <>
                    <strong>O que entrou</strong>: as <strong>entradas financeiras</strong> registradas na
                    Gestão, cada uma distribuída para as cobranças de uma ou mais reservas. São elas que
                    quitam a reserva.
                  </>,
                  <>
                    <strong>O que o banco confirma</strong>: o extrato do banco importado. A conciliação liga
                    cada entrada do sistema a um movimento do extrato, para ter certeza de que o dinheiro
                    caiu na conta e de que nada foi contado duas vezes.
                  </>,
                ]}
              />
              <P>
                Nada é apagado: cancelar uma entrada, desfazer uma baixa ou desfazer uma conciliação deixa
                tudo registrado no histórico, com data e autor.
              </P>

              <SubHeading>Para que serve a tela Contas?</SubHeading>
              <P>
                Cadastra <strong>onde o dinheiro entra</strong>. Toda entrada financeira precisa de uma
                conta. Há quatro tipos:
              </P>
              <List
                items={[
                  <>
                    <strong>Conta bancária</strong>: com banco, agência, número, titular e chave Pix
                    (opcional). Há um atalho para preencher o Banco do Brasil (banco 001). É a conta que
                    passa pela conciliação com o extrato.
                  </>,
                  <>
                    <strong>Caixa (dinheiro)</strong>: recebimentos em dinheiro vivo. Já entram como
                    conferidos, porque não passam pelo banco.
                  </>,
                  <>
                    <strong>Cartão</strong>: recebimentos no cartão, pelo valor cheio, ainda sem as taxas.
                    Ficam pendentes até haver os dados da maquininha (ainda não existe essa integração).
                  </>,
                  <>
                    <strong>Outros (fora do banco)</strong>: dinheiro que não caiu na conta da pousada, como
                    os recebimentos na Conta da Érika. Já entram como conferidos e não somam no saldo do
                    banco.
                  </>,
                ]}
              />
              <P>
                Ao cadastrar, informa-se o <strong>saldo inicial</strong> e a data desse saldo (os
                valores reais da conta). A partir daí, o sistema calcula o saldo somando as entradas
                registradas. A tela mostra o saldo interno e as últimas movimentações de cada conta.
              </P>
              <List
                items={[
                  <><strong>De onde vêm os dados:</strong> Digitação do administrador.</>,
                  <><strong>O que o sistema faz com eles:</strong> Guarda a conta e calcula o saldo pelas entradas registradas depois da data do saldo inicial.</>,
                  <><strong>Para onde vão:</strong> As contas aparecem como opção ao registrar entradas, ao dar baixa em lotes e na Conciliação.</>,
                ]}
              />

              <SubHeading>Como uma entrada de dinheiro nasce no sistema?</SubHeading>
              <P>Há quatro caminhos, todos levando ao mesmo tipo de registro (a entrada financeira):</P>
              <List
                items={[
                  <>
                    <strong>Na ficha da reserva</strong>, botão de nova entrada: para extras e consumo
                    recebidos diretamente (Pix, dinheiro, cartão…). Informa-se valor, data, forma e conta.
                    A hospedagem de reserva de OTA não entra por aqui: ela é recebida pelo lote.
                  </>,
                  <>
                    <strong>Na baixa de um lote de OTA</strong> (Hospedagem &gt; Lotes): uma única entrada
                    no valor do depósito, distribuída entre as reservas do lote.
                  </>,
                  <>
                    <strong>Pela leitura diária dos pagamentos da Stays</strong> (03:30): dá baixa nos lotes
                    pagos e lança os pagamentos diretos na Conta Principal. Só grava se a trava do servidor
                    estiver ligada; senão apenas simula. Um mesmo pagamento nunca é lançado duas vezes.
                  </>,
                  <>
                    <strong>Pelo pagamento da conta de consumo</strong>: quando a camareira marca a conta de
                    bar/frigobar como paga no aplicativo, a Gestão lança a entrada na reserva com a data e a
                    forma informadas (ver pergunta 20, assunto Consumo).
                  </>,
                ]}
              />
              <P><strong>Situação de conferência de cada entrada</strong></P>
              <List
                items={[
                  <>Em dinheiro ou na Conta da Érika: já resolvida (não passa pelo banco da pousada).</>,
                  <>No cartão: pendente até haver os dados da maquininha.</>,
                  <>Pix, transferência ou depósito na conta bancária: pendente até ser ligada ao extrato na Conciliação.</>,
                ]}
              />
              <P>
                Uma conferência manual (&quot;conferida à mão&quot;) pode ser marcada, mas não liga a entrada ao
                extrato; para isso use a Conciliação.
              </P>

              <SubHeading>O que se faz na tela Transações?</SubHeading>
              <P>
                É a lista de tudo o que foi lançado no sistema como entrada de dinheiro, conciliado ou não,
                com filtros por período, forma de recebimento e situação. Abrindo uma entrada, dá para:
              </P>
              <List
                items={[
                  <>
                    <strong>Distribuir</strong> o valor entre as cobranças de uma ou mais reservas (buscando
                    por hóspede ou código). A distribuição respeita o valor recebido e o saldo de cada
                    cobrança. Hospedagem de OTA é distribuída pelo lote; extras e consumo, diretamente.
                  </>,
                  <>
                    <strong>Editar</strong> ou <strong>cancelar</strong> a entrada. Cancelada, ela continua
                    guardada no histórico, sem destinos.
                  </>,
                  <>Ir direto para a Conciliação daquela entrada.</>,
                ]}
              />
              <P>
                As <strong>saídas</strong> (pagamentos feitos pela pousada) ainda não são lançadas no
                sistema da Gestão: por enquanto elas aparecem só pelo extrato do banco, classificadas na
                Conciliação.
              </P>
              <List
                items={[
                  <><strong>De onde vêm os dados:</strong> Os quatro caminhos descritos no assunto anterior.</>,
                  <><strong>O que o sistema faz com eles:</strong> Guarda cada entrada e sua distribuição pelas cobranças; atualiza o saldo da conta e a situação das reservas.</>,
                  <><strong>Para onde vão:</strong> Ficha da reserva (recebido e falta receber), Contas, Conciliação, Relatório financeiro e a coluna &quot;Pagamento&quot; das notas emitidas.</>,
                ]}
              />

              <SubHeading>Como funciona a Conciliação bancária?</SubHeading>
              <P>
                Conciliar é ligar o que entrou no banco ao que está registrado no sistema, um par de cada
                vez, para ter certeza de que todo dinheiro está explicado e nenhum foi contado duas vezes.
              </P>
              <P><strong>Importar o extrato</strong></P>
              <P>
                O extrato entra por <strong>arquivo</strong>: o administrador baixa no site do banco o
                arquivo OFX ou a planilha Excel e envia na tela. Não existe ligação direta com o banco.
                Antes de gravar, a tela mostra uma prévia e confere se o arquivo é da conta escolhida.
                Movimentos que já estavam no extrato não são repetidos, mesmo importando o mesmo arquivo
                duas vezes. O arquivo em si não fica guardado — só os movimentos lidos dele.
              </P>
              <P><strong>Ligar os pares</strong></P>
              <List
                items={[
                  <>
                    A tela tem duas colunas: <strong>No banco</strong> (extrato) e{" "}
                    <strong>No sistema</strong> (entradas registradas). Ao marcar um movimento de um lado, o
                    do outro lado com o mesmo valor é sugerido sozinho; confira e toque em{" "}
                    <strong>Conciliar</strong>.
                  </>,
                  <>
                    Dá para ligar vários de um lado a um do outro (ex.: um depósito da OTA com várias
                    entradas). Se a soma diferir um pouco (até R$ 100,00), é possível conciliar aceitando a
                    diferença, com confirmação.
                  </>,
                  <>
                    <strong>Classificar</strong>: entradas do banco que não são de hóspede (rendimento,
                    devolução, transferência entre contas) recebem uma categoria e saem da lista. As saídas
                    do banco também são classificadas por categoria.
                  </>,
                  <>
                    <strong>Descontar devolução</strong>: se parte de um recebimento foi devolvida ao
                    hóspede, marca-se a saída correspondente, e o valor é abatido da entrada.
                  </>,
                  <>
                    <strong>Desfazer</strong> uma conciliação só desfaz a ligação; nenhum lançamento é
                    apagado.
                  </>,
                ]}
              />
              <List
                items={[
                  <><strong>De onde vêm os dados:</strong> Arquivo do extrato enviado pelo administrador e as entradas registradas no sistema.</>,
                  <><strong>O que o sistema faz com eles:</strong> Lê os movimentos, evita repetições, sugere pares pelo valor e grava as ligações e classificações.</>,
                  <><strong>Para onde vão:</strong> Selo &quot;extrato&quot; das reservas, situação das entradas em Transações, coluna
                    &quot;Pagamento&quot; das notas emitidas e Relatório financeiro (saídas por categoria).</>,
                ]}
              />

              <SubHeading>O que mostra o Relatório financeiro?</SubHeading>
              <P>
                Para o período escolhido, mostra as <strong>entradas</strong>, as <strong>saídas</strong>{" "}
                e o <strong>resultado</strong> (entradas menos saídas). As entradas vêm do sistema (pela
                forma como o hóspede pagou) e do banco (pela categoria dada na conciliação); as saídas vêm
                do extrato do banco, pela categoria dada na conciliação. Entradas do banco ainda sem
                categoria aparecem destacadas.
              </P>
              <P>
                É um retrato do <strong>caixa</strong> das estadias (o que entrou e saiu de fato), e não o
                lucro da pousada: compras, salários e demais despesas lançadas no Módulo gerencial não
                entram aqui.
              </P>

              <SubHeading>Qual a diferença entre o Financeiro da Gestão e o Módulo gerencial?</SubHeading>
              <P>São dois controles independentes, que não trocam dados entre si:</P>
              <List
                items={[
                  <>
                    <strong>Financeiro da Gestão</strong>: o dinheiro que <strong>entra</strong> pelas
                    estadias — reserva a reserva, com repasses de OTA e conferência com o extrato do banco.
                  </>,
                  <>
                    <strong>Módulo gerencial</strong>: as <strong>despesas</strong> (compras, contas
                    recorrentes a pagar, ativo permanente) e o <strong>Resultado mensal</strong>, que calcula
                    a receita de hospedagem direto da Stays (indicadores) e a de bar/frigobar direto das
                    contas de consumo.
                  </>,
                ]}
              />
              <P>
                Por isso, registrar um recebimento na Gestão não muda o Resultado mensal, e lançar uma
                despesa no Módulo gerencial não aparece no Relatório financeiro da Gestão.
              </P>
              <P><strong>Comissão da OTA</strong></P>
              <P>
                No Financeiro da Gestão, a comissão serve para calcular quanto a OTA vai depositar (o
                líquido do lote). Ela não reduz o valor da nota fiscal de hospedagem, que é emitida pelo
                valor bruto da reserva (ver pergunta 22, assunto sobre o valor da nota de hospedagem).
              </P>

              <SubHeading>Com quais sistemas de fora o Financeiro conversa?</SubHeading>
              <List
                items={[
                  <>
                    <strong>Stays</strong>: lê os pagamentos registrados em cada reserva e as formas de
                    pagamento cadastradas (para saber se foi Pix, banco, cartão ou dinheiro), além das
                    comissões sugeridas. Só leitura; nada é escrito na Stays.
                  </>,
                  <>
                    <strong>Banco</strong>: não há ligação direta. O extrato entra por arquivo (OFX ou Excel)
                    enviado pelo administrador. Nenhum pagamento é feito pelo sistema.
                  </>,
                  <>
                    <strong>Maquininha de cartão</strong>: ainda não integrada. Por isso as entradas no
                    cartão ficam pendentes, pelo valor cheio, sem as taxas.
                  </>,
                  <>
                    <strong>Aplicativo das camareiras</strong> (dentro do próprio sistema): fonte das contas
                    de consumo pagas, lidas direto do banco de dados.
                  </>,
                ]}
              />
            </div>
          </AccordionPanel>
        </AccordionItem>
        <AccordionItem value="gestao-fiscal">
          <AccordionTrigger>
            <span className="text-left">22. Como funciona a área Fiscal do menu Gestão (notas fiscais)?</span>
          </AccordionTrigger>
          <AccordionPanel>
            <div className="space-y-3">
              <P>
                A área <strong>Fiscal</strong> do menu Gestão tem as telas Visão geral, Emitir notas, Notas emitidas, Notas recebidas, Produtos, Contabilidade e Situação. Abaixo, cada assunto explica a tela e, em detalhe, como o sistema conversa com os sistemas do governo para emitir, consultar, cancelar e receber notas. Os nomes técnicos estão explicados no glossário, no último assunto.
              </P>

              <SubHeading>Quais notas a pousada emite e quando cada uma pode sair?</SubHeading>
              <P>Cada estadia pode gerar dois tipos de nota, emitidos em lugares diferentes do governo:</P>
              <List
                items={[
                  <>
                    <strong>Nota de hospedagem (NFS-e, nota de serviço)</strong>: diárias + extras lançados
                    na reserva. Só pode ser emitida <strong>depois do check-out</strong> (sem horário de
                    saída informado, fica liberada no dia seguinte). É enviada ao{" "}
                    <strong>portal nacional da nota de serviço</strong>, do governo federal.
                  </>,
                  <>
                    <strong>Nota de consumo (NFC-e, nota ao consumidor)</strong>: o bar e o frigobar. Sai{" "}
                    <strong>uma nota por conta de consumo</strong>, e só depois que a conta foi paga. É
                    enviada à <strong>SEFAZ do Rio Grande do Norte</strong> (a Secretaria da Fazenda do
                    estado), por meio do serviço que atende o RN (SVRS).
                  </>,
                ]}
              />
              <P>
                O consumo <strong>nunca</strong> entra na nota de hospedagem nova: sai sempre na nota de
                consumo. Notas de hospedagem antigas, emitidas antes dessa regra, podem ter levado o consumo
                junto; nesses casos a tela mostra &quot;Incluído na hospedagem (nota antiga)&quot; e não pede
                nota de consumo. Se essa nota antiga for cancelada, o consumo volta a ficar pendente.
              </P>
              <P><strong>Nada sai sozinho</strong></P>
              <P>
                Nenhuma nota é emitida automaticamente. Cada botão mostra o valor e quem recebe a nota, e só
                envia depois da confirmação de um administrador. Se o valor mudar entre a prévia e o envio
                (por exemplo, alguém corrigiu a reserva), nada é enviado e a tela pede para confirmar o valor
                novo.
              </P>
              <P><strong>Ambiente de teste</strong></P>
              <P>
                A nota de consumo pode estar ligada no <strong>ambiente de teste</strong> do governo
                (homologação). Nota de teste não tem valor fiscal: aparece marcada como &quot;Teste&quot;, fica
                numa aba própria e não conta em nenhum total nem como nota emitida. Qual ambiente está ligado
                aparece em Fiscal &gt; Situação.
              </P>

              <SubHeading>Qual valor vai na nota de hospedagem? A comissão da OTA é descontada?</SubHeading>
              <P>
                A nota de hospedagem sai pelo <strong>valor bruto</strong>: o total da reserva na Stays
                (diárias + extras), menos só o consumo de bar e frigobar, que tem nota própria. A comissão
                da OTA <strong>não</strong> é descontada do valor da nota — ela é usada apenas para calcular
                quanto a OTA vai depositar (o lote) e é uma despesa da pousada.
              </P>
              <P>
                Exemplo: reserva da Booking de R$ 1.000 com 15% de comissão → nota de R$ 1.000; a pousada
                espera receber R$ 850 da Booking; os R$ 150 são despesa de comissão.
              </P>
              <P>
                Exceção: se o administrador corrigir à mão os valores da reserva na ficha da Gestão, a nota
                sai pelo valor corrigido. Reserva cancelada não tem nota de hospedagem. Reserva cujo valor é
                exatamente R$ 0,00 pode ser marcada como <strong>Cortesia 100% (sem nota)</strong>, com
                observação de quem marcou; cortesia parcial continua com nota, pelo valor reduzido.
              </P>

              <SubHeading>Para que servem a Visão geral e a tela Emitir notas?</SubHeading>
              <P>
                A <strong>Visão geral</strong> resume o que pede atenção: hóspedes que já saíram e ainda
                estão sem nota, reservas com nota só de teste, notas recusadas ou sem resposta, o total do
                mês (hospedagem e consumo somados), avisos do certificado digital e de configuração, e a
                última busca de notas recebidas.
              </P>
              <P>
                <strong>Emitir notas</strong> lista as reservas já encerradas e o que falta em cada uma, com
                o valor previsto de cada nota e um botão para emitir (hospedagem ou, escolhendo a conta, a de
                consumo). Os filtros separam &quot;pendentes&quot;, &quot;não aceitas ou sem resposta&quot;, &quot;só
                teste&quot; e &quot;todas as reservas encerradas&quot;. Importante: &quot;pendente&quot; considera só as
                notas feitas por este sistema — se alguma foi emitida por fora (direto no portal), confira
                antes de emitir outra (ver o assunto Notas emitidas, mais abaixo).
              </P>
              <P>
                As notas também podem ser emitidas pela ficha de cada reserva (Hospedagem &gt; Reservas),
                no painel &quot;Notas fiscais da reserva&quot;, que funciona da mesma forma.
              </P>
              <List
                items={[
                  <><strong>De onde vêm os dados:</strong> Reservas da Stays, cobranças e contas de consumo da Gestão, notas já emitidas.</>,
                  <><strong>O que o sistema faz com eles:</strong> Calcula o valor de cada nota e a situação de cada reserva.</>,
                  <><strong>Para onde vão:</strong> Apenas a tela; a emissão em si é explicada nas perguntas 4 e 5.</>,
                ]}
              />

              <SubHeading>Passo a passo: como a nota de hospedagem é emitida, consultada e cancelada no portal nacional?</SubHeading>
              <P><strong>Emissão</strong></P>
              <List
                items={[
                  <>
                    <strong>Prévia</strong>: o sistema recalcula o valor (diárias + extras) e mostra quem
                    recebe a nota. Nome e CPF ou CNPJ são obrigatórios; telefone e e-mail, opcionais. Ao
                    digitar um CNPJ, os dados da empresa são puxados da base pública da Receita (pergunta
                    11). A competência é a data do check-out, salvo escolha diferente na confirmação.
                  </>,
                  <>
                    <strong>Montagem</strong>: o servidor monta a declaração do serviço no formato oficial do
                    governo (um arquivo XML, a chamada DPS), com a descrição &quot;serviços de hospedagem&quot;,
                    o hóspede, as datas e o valor.
                  </>,
                  <>
                    <strong>Assinatura</strong>: o arquivo é assinado com o <strong>certificado digital
                    A1</strong> da pousada (o e-CNPJ, a &quot;assinatura eletrônica&quot; da empresa), que fica
                    guardado só no servidor.
                  </>,
                  <>
                    <strong>Envio</strong>: o arquivo assinado vai para o servidor de produção do portal
                    nacional da nota de serviço (Sefin Nacional), por uma conexão protegida em que o próprio
                    certificado identifica a pousada. O endereço é fixo; nada vindo de fora escolhe para onde
                    enviar.
                  </>,
                  <>
                    <strong>Resposta</strong>: se autorizada, a nota recebe número e chave de acesso, e o
                    arquivo oficial autorizado é guardado de forma cifrada. Se recusada, a tela mostra o
                    motivo e permite corrigir e emitir de novo. Se a resposta não chegar (queda de conexão),
                    a nota fica &quot;aguardando resposta&quot; e <strong>não é reenviada</strong>: o botão
                    &quot;Consultar resultado&quot; pergunta ao portal o que aconteceu, evitando nota em dobro.
                  </>,
                ]}
              />
              <P><strong>PDF e arquivo oficial</strong></P>
              <P>
                O PDF (DANFSe) é gerado na hora a partir do arquivo autorizado, no modelo nacional, com uma
                faixa com a logomarca da pousada acima do quadro oficial. Gerar o PDF não altera nem emite
                nada. O arquivo oficial (XML) pode ser baixado pelo administrador.
              </P>
              <P><strong>Cancelamento</strong></P>
              <P>
                Escolhe-se o motivo (erro na emissão, serviço não prestado ou outros) e escreve-se uma
                explicação. O sistema envia ao portal um pedido de cancelamento assinado com o certificado.
                O cancelamento é <strong>definitivo</strong>. A nota cancelada continua guardada para
                consulta (com o arquivo do cancelamento), e a reserva pode receber uma nota nova. Se o
                pedido ficar sem resposta, a tela orienta a consultar a situação antes de tentar de novo.
              </P>
              <List
                items={[
                  <><strong>De onde vêm os dados:</strong> Reserva (Stays + correções da Gestão), cadastro de clientes e certificado digital.</>,
                  <><strong>O que o sistema faz com eles:</strong> Monta, assina e envia ao portal nacional; guarda a resposta e o arquivo autorizado.</>,
                  <><strong>Para onde vão:</strong> Portal nacional da NFS-e (a nota passa a existir oficialmente), lista de Notas emitidas,
                    cadastro do cliente, Relatório para a contabilidade.</>,
                ]}
              />

              <SubHeading>Passo a passo: como a nota de consumo é emitida, consultada e cancelada na SEFAZ?</SubHeading>
              <P><strong>Condições para emitir</strong></P>
              <List
                items={[
                  <>A conta de consumo precisa estar <strong>paga</strong> e <strong>associada a uma reserva</strong> (ver pergunta 20, assunto Consumo).</>,
                  <>
                    Todo produto da conta precisa estar <strong>ligado a uma linha da planilha da
                    contabilidade</strong> em Fiscal &gt; Produtos (ver o assunto Produtos, mais abaixo). Um produto sem ligação
                    bloqueia a nota inteira.
                  </>,
                  <>Consumo lançado à mão sem produtos do cardápio também bloqueia, até ser corrigido na reserva.</>,
                ]}
              />
              <P><strong>Emissão</strong></P>
              <List
                items={[
                  <>
                    <strong>Prévia</strong>: itens, valores e a taxa de serviço. A taxa de 10% do bar segue
                    a regra definida pela contabilidade no servidor (fora da nota ou dentro dela). CPF ou CNPJ
                    na nota é opcional.
                  </>,
                  <>
                    <strong>Releitura na hora</strong>: no momento de enviar, o sistema relê a conta direto
                    do aplicativo das camareiras e confere se ela não mudou desde a prévia.
                  </>,
                  <>
                    <strong>Número</strong>: o sistema reserva o próximo número da série antes de enviar, e
                    um pedido repetido devolve a mesma nota (nunca duas para a mesma conta).
                  </>,
                  <>
                    <strong>Assinatura e QR code</strong>: o arquivo (XML) é assinado com o mesmo certificado
                    digital A1 da pousada. O QR code impresso na nota usa um código de segurança fornecido pela
                    SEFAZ (CSC), guardado só no servidor.
                  </>,
                  <>
                    <strong>Envio</strong>: o arquivo vai para o autorizador do RN (SVRS), por conexão
                    protegida com o certificado. Se autorizada, a nota recebe protocolo da SEFAZ, data e hora.
                    Se recusada, guarda o código e o motivo. Sem resposta, fica &quot;aguardando&quot; e nunca é
                    reenviada: o botão de consulta pergunta à SEFAZ se a nota foi aceita.
                  </>,
                ]}
              />
              <P><strong>Numeração parada</strong></P>
              <P>
                Se a SEFAZ recusar o mesmo número três vezes, a série para e nenhuma nota de consumo sai até
                o administrador decidir em Fiscal &gt; Situação: <strong>tentar de novo</strong> o mesmo
                número (quando o motivo da recusa já foi corrigido) ou <strong>pular o número</strong>, que
                fica sem nota para sempre — nesse caso a contabilidade precisa regularizar esse número na
                SEFAZ. Pular não pode ser desfeito.
              </P>
              <P><strong>PDF, arquivo e cancelamento</strong></P>
              <P>
                O PDF (DANFE da NFC-e) e o arquivo oficial (XML) ficam disponíveis na reserva e em Notas
                emitidas. O cancelamento pede um motivo, é enviado à SEFAZ e não pode ser desfeito; depois
                dele, a conta volta a ficar sem nota e pode receber uma nova.
              </P>
              <List
                items={[
                  <><strong>De onde vêm os dados:</strong> Conta de consumo paga (aplicativo das camareiras), vínculos de produtos, certificado e CSC.</>,
                  <><strong>O que o sistema faz com eles:</strong> Confere a conta, reserva o número, monta, assina e envia à SEFAZ; guarda a resposta.</>,
                  <><strong>Para onde vão:</strong> SEFAZ-RN (a nota passa a existir oficialmente), Notas emitidas, reserva, Relatório para a contabilidade.</>,
                ]}
              />

              <SubHeading>O que mostra a tela Notas emitidas e a conferência com o portal nacional?</SubHeading>
              <P>
                É a lista única das notas de hospedagem e de consumo emitidas por este sistema, com filtros
                por período (últimos 90 dias ou todo o período), tipo e situação. Cada linha mostra número,
                valor, quem recebeu, a reserva, os botões de PDF/XML/cancelar e a coluna{" "}
                <strong>Pagamento</strong>, que diz se o dinheiro daquela nota já está conciliado (na de
                hospedagem, diárias e extras — na OTA, o líquido do lote; na de consumo, só aquela conta).
                Notas de teste ficam numa aba separada.
              </P>
              <P><strong>Conferência com o portal nacional</strong></P>
              <P>
                O sistema também busca no portal nacional (no serviço de distribuição chamado ADN) todas as
                notas de serviço em nome da pousada, <strong>inclusive as emitidas fora deste
                sistema</strong> — por exemplo, direto no site do governo. Essa conferência mostra as notas
                vistas no portal e os avisos recebidos (cancelamentos e alterações). Uma nota de hospedagem
                emitida fora pode ser ligada à reserva correspondente: o sistema sugere as ligações seguras
                (mesmo hóspede e estadia) e deixa as duvidosas para uma pessoa confirmar. Ligada, a reserva
                deixa de aparecer como &quot;sem nota&quot;.
              </P>

              <SubHeading>Como funcionam as Notas recebidas (compras, fretes e serviços)?</SubHeading>
              <P>
                São as notas que <strong>outras empresas emitiram para a pousada</strong>. Elas chegam
                sozinhas, sem ninguém digitar, por buscas automáticas nos sistemas do governo, todo dia às
                03:00 (e, se o agendador do banco estiver ligado, de hora em hora). O botão &quot;Atualizar
                agora&quot; em Situação faz a busca na hora (pode levar até um minuto).
              </P>
              <List
                items={[
                  <>
                    <strong>Compras (NF-e) e fretes (CT-e)</strong>: buscados no serviço nacional de
                    distribuição de documentos da SEFAZ, que entrega, em ordem, tudo o que foi emitido para o
                    CNPJ da pousada. Muitas vezes a SEFAZ libera primeiro só um <strong>resumo</strong>
                    (fornecedor, valor e data). Para liberar a nota completa, o sistema pode registrar
                    automaticamente a <strong>Ciência da Operação</strong> — um aviso à SEFAZ de que a pousada
                    tomou conhecimento da nota, que <strong>não</strong> confirma nem recusa a compra (isso
                    só acontece se essa opção estiver ligada no servidor, e até 10 dias depois da emissão).
                    Confirmar, desconhecer ou dizer que a operação não aconteceu são atos fiscais que o
                    sistema nunca faz sozinho.
                  </>,
                  <>
                    <strong>Serviços (NFS-e) tomados pela pousada</strong>: buscados no portal nacional da
                    nota de serviço (ADN), junto com a conferência das notas emitidas.
                  </>,
                  <>
                    <strong>Cupons de compra (NFC-e)</strong>: a SEFAZ não envia cupons para quem comprou.
                    Aparecem aqui os cupons lançados em <strong>Compras</strong> (Módulo gerencial) com o link
                    do QR code ou os 44 números do cupom no número da nota ou nas observações. O sistema não
                    confere esses cupons na SEFAZ.
                  </>,
                  <>
                    <strong>Arquivo histórico</strong>: documentos de exportações mensais do serviço SIEG,
                    feitas antes de o sistema buscar as notas direto na SEFAZ. Não recebe documentos novos;
                    serve para consultar o passado.
                  </>,
                ]}
              />
              <P><strong>Cuidados com a SEFAZ</strong></P>
              <P>
                A SEFAZ limita as consultas (cerca de 20 consultas individuais por hora) e manda esperar
                quando não há nada novo. O sistema respeita isso: faz uma busca por vez, nunca volta atrás na
                fila, pausa 65 minutos quando a SEFAZ pede e continua de onde parou na próxima vez. Se outro
                sistema consultar o mesmo CNPJ, o trecho pulado é buscado depois, nota a nota.
              </P>
              <P>
                <strong>Nota recebida não é despesa paga</strong>: esta tela só mostra o documento (com PDF e
                XML). O lançamento da despesa continua sendo feito em Compras, no Módulo gerencial.
              </P>
              <List
                items={[
                  <><strong>De onde vêm os dados:</strong> SEFAZ (NF-e e CT-e), portal nacional da NFS-e (ADN), lançamentos de Compras e o arquivo SIEG.</>,
                  <><strong>O que o sistema faz com eles:</strong> Busca, guarda o arquivo original de forma cifrada e separa por tipo e mês; notas canceladas pelo emitente ficam fora do valor do mês.</>,
                  <><strong>Para onde vão:</strong> Tela Notas recebidas e o resumo da Visão geral. Nada é lançado automaticamente como despesa.</>,
                ]}
              />

              <SubHeading>Por que cada produto precisa ser ligado à planilha da contabilidade?</SubHeading>
              <P>
                A nota de consumo precisa informar, para cada produto, os códigos de imposto corretos (a
                classificação fiscal da mercadoria). Esses códigos vêm de uma planilha enviada pela
                contabilidade. Na tela <strong>Produtos</strong>, cada produto do frigobar e do bar (do
                cardápio das Listas operacionais) é ligado a uma linha dessa planilha.
              </P>
              <List
                items={[
                  <>A tela sugere a linha pelo nome, mas só vale o que uma pessoa confirmou.</>,
                  <>&quot;Confirmar todos de nome igual&quot; confirma de uma vez os produtos com nome idêntico a uma linha já liberada.</>,
                  <>Linha que ainda &quot;aguarda a contabilidade&quot; bloqueia a nota com aquele produto.</>,
                  <>Se a planilha mudar depois da confirmação, a tela pede para escolher a linha de novo.</>,
                  <>O preço da planilha é só referência: a nota usa o valor cobrado de verdade na conta do hóspede.</>,
                ]}
              />

              <SubHeading>O que a tela Contabilidade entrega?</SubHeading>
              <P>
                Escolhendo o mês, baixa-se o relatório das notas emitidas — de hospedagem e de consumo,
                separadamente — em <strong>planilha Excel</strong> ou num <strong>pacote ZIP</strong> com a
                planilha e os arquivos oficiais (XML) de cada nota, para a contabilidade conferir e importar
                no sistema dela. O mês de cada nota é decidido pela data de emissão que está dentro do
                arquivo oficial. Se alguma leitura falhar, o arquivo não sai (em vez de sair incompleto
                parecendo certo). Notas de consumo emitidas em ambiente de teste saem marcadas como teste.
              </P>
              <P><strong>Conferência do consumo</strong></P>
              <P>
                A mesma tela aponta três tipos de divergência: conta paga no aplicativo sem o recebimento
                lançado na reserva, nota de consumo emitida sem o recebimento na reserva, e valor recebido na
                reserva ainda sem nota de consumo.
              </P>
              <P>
                O envio à contabilidade é feito pelo administrador (o sistema só gera os arquivos; não envia
                e-mail).
              </P>

              <SubHeading>O que é conferido na tela Situação?</SubHeading>
              <P>É o painel de saúde do que precisa estar em ordem para emitir e receber notas:</P>
              <List
                items={[
                  <>
                    <strong>Certificado digital</strong>: quantos dias faltam para vencer e se é mesmo da
                    empresa cadastrada. Sem ele não se emite nem se busca nota. Renovar antes do vencimento é
                    essencial.
                  </>,
                  <>CNPJ da empresa, dados do emitente da nota de consumo e as chaves de proteção usadas para guardar as notas cifradas.</>,
                  <>Numeração da nota de consumo (série e último número) e a decisão sobre número parado (ver acima o passo a passo da nota de consumo).</>,
                  <>O que está ligado ou desligado: nota de hospedagem, nota de consumo (teste ou produção), buscas de notas recebidas, ciência automática. Quem liga e desliga é quem cuida do sistema, no servidor; a tela só mostra.</>,
                  <>
                    <strong>Testar conexão</strong>: confere se os serviços do governo respondem, usando o
                    certificado, sem emitir nem alterar nenhuma nota.
                  </>,
                  <>
                    <strong>Atualizar agora</strong>: busca as notas recebidas e mostra o resultado de cada
                    fonte (notas novas, nada novo, busca parcial ou não concluída).
                  </>,
                ]}
              />
              <P>A tela nunca mostra senha, chave ou o arquivo do certificado: só se cada item está presente e em ordem.</P>

              <SubHeading>Resumo: com quais sistemas externos a área Fiscal conversa e como protege os dados?</SubHeading>
              <List
                items={[
                  <>
                    <strong>Portal nacional da NFS-e — emissão (Sefin Nacional)</strong>: emitir, consultar e
                    cancelar a nota de hospedagem. Conexão protegida com o certificado digital; endereço fixo
                    de produção.
                  </>,
                  <>
                    <strong>Portal nacional da NFS-e — distribuição (ADN)</strong>: leitura das notas de
                    serviço em nome da pousada (emitidas aqui ou fora) e das notas de serviço tomadas. Só
                    leitura.
                  </>,
                  <>
                    <strong>SEFAZ do Rio Grande do Norte (autorizador SVRS)</strong>: emitir, consultar e
                    cancelar a nota de consumo; conferir se o serviço está no ar.
                  </>,
                  <>
                    <strong>SEFAZ — distribuição nacional de documentos</strong>: receber NF-e de compras e
                    CT-e de fretes e registrar a Ciência da Operação (quando ligada).
                  </>,
                  <>
                    <strong>Base pública da Receita Federal</strong> (pelos serviços abertos BrasilAPI e, como
                    reserva, Minha Receita): ao digitar um CNPJ, traz razão social, nome fantasia, situação
                    (ativa, baixada…) e endereço. A resposta fica guardada por 24 horas. A emissão nunca
                    depende dessa consulta: se ela falhar, preenche-se à mão.
                  </>,
                  <>
                    <strong>Stays</strong>: fonte das reservas, valores e hóspedes usados nas notas (só
                    leitura).
                  </>,
                  <>
                    <strong>Aplicativo das camareiras e Compras</strong> (dentro do próprio sistema): contas de
                    consumo pagas e cupons de compra lançados, lidos direto do banco de dados.
                  </>,
                ]}
              />
              <P><strong>Proteção dos dados</strong></P>
              <List
                items={[
                  <>O <strong>CPF nunca é enviado</strong> a nenhum serviço de consulta: só é conferido se os dígitos estão corretos. O CPF vai apenas dentro da própria nota fiscal, para o governo.</>,
                  <>O certificado digital, a senha dele e o código do QR code ficam só no servidor e nunca aparecem em tela ou em registro de erros.</>,
                  <>O conteúdo de cada nota (emitida ou recebida) fica guardado de forma cifrada.</>,
                  <>Mensagens de erro mostradas na tela são frases simples; o detalhe técnico fica em &quot;Detalhes&quot;, sem dados pessoais.</>,
                ]}
              />

              <SubHeading>Glossário: o que significam os nomes técnicos das telas?</SubHeading>
              <List
                items={[
                  <><strong>NFS-e</strong>: nota fiscal de serviço eletrônica (aqui, a de hospedagem).</>,
                  <><strong>NFC-e</strong>: nota fiscal de consumidor eletrônica, o &quot;cupom fiscal&quot; (aqui, a de consumo).</>,
                  <><strong>NF-e</strong>: nota fiscal eletrônica de mercadorias (as compras feitas pela pousada).</>,
                  <><strong>CT-e</strong>: conhecimento de transporte eletrônico (a nota de frete).</>,
                  <><strong>XML</strong>: o arquivo oficial da nota, que vale juridicamente. O PDF é só a versão para leitura.</>,
                  <><strong>DANFSe / DANFE</strong>: o PDF de leitura da nota de serviço / da nota de consumo.</>,
                  <><strong>Chave de acesso</strong>: o número longo que identifica cada nota no governo.</>,
                  <><strong>Protocolo</strong>: o comprovante de que o governo recebeu e autorizou (ou cancelou) a nota.</>,
                  <><strong>Certificado digital A1 (e-CNPJ)</strong>: arquivo que funciona como a assinatura eletrônica da empresa; vence todo ano.</>,
                  <><strong>SEFAZ</strong>: Secretaria da Fazenda do estado. <strong>SVRS</strong>: o serviço que autoriza as notas de consumo de vários estados, entre eles o RN.</>,
                  <><strong>Portal nacional / Sefin Nacional / ADN</strong>: o sistema do governo federal para notas de serviço; Sefin recebe as emissões e ADN distribui as notas para consulta.</>,
                  <><strong>CSC</strong>: código de segurança da SEFAZ usado para gerar o QR code da nota de consumo.</>,
                  <><strong>Homologação</strong>: ambiente de teste do governo; a nota emitida ali não tem valor fiscal.</>,
                  <><strong>Ciência da Operação</strong>: aviso de que a pousada tomou conhecimento de uma nota de compra; libera a nota completa sem confirmar nem recusar a compra.</>,
                  <><strong>Competência</strong>: o mês a que o serviço se refere (na hospedagem, o do check-out).</>,
                ]}
              />
            </div>
          </AccordionPanel>
        </AccordionItem>
      </Accordion>
    </div>
  );
}
