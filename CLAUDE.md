# My Stats — contexto do projeto

App pessoal (PWA instalado na tela de início do iPhone) do **Galli**, criador de TikTok LIVE (canta nas lives).
Mostra diamantes, recompensas, saques, estatísticas e metas. Fala sempre em **português do Brasil**, de forma simples
(o Galli não é programador).

- Repositório: `sonoracompany/My-Stats` · branch padrão `main` (transferido de `andregustavooficial/My-Stats` em nov/2026)
- App publicado: https://sonoracompany.github.io/My-Stats/ (o endereço antigo `andregustavooficial.github.io/My-Stats` deixou de
  valer com a transferência; o app precisa ser adicionado de novo à tela de início pelo endereço novo)
- Hospedagem: GitHub Pages, publicado pelo workflow `.github/workflows/pages.yml` a cada push em `main` que mexa em `app/`
  (o passo "Stamp version" troca `__V__` pelo commit, para o iPhone não usar arquivos antigos).
- Banco: Supabase (URL e chave anon pública em `app/app.js`; os dados são protegidos por RLS "owner" em cada tabela).

## Como o Galli gosta de trabalhar

1. **Mudança visual:** primeiro uma prévia em HTML (Artifact) para ele ver; só aplica no app quando ele aprovar.
   A prévia de design está em `design/preview.html` (página única com todas as telas e botões para trocar tema/tela).
2. **Publicar:** quando ele disser "pode publicar"/"pode aplicar": commit → PR da branch de trabalho para `main` → merge.
   O GitHub Pages atualiza em ~2 minutos; o app tem atualização automática (`checkUpdate()` em `app.js`).
3. Antes de publicar, testar as telas com dados de exemplo (Playwright com um Supabase falso) e conferir prints.
4. Mudanças no banco: escrever o SQL em `supabase/migrations/NNN_*.sql` e mandar o comando pronto para ele colar no
   SQL Editor do Supabase. O app deve continuar funcionando se a tabela ainda não existir (`optional: true` em `ENTITIES`).
5. Ele é direto: se não gostar, diz "outra proposta". Não copiar referências "na cara dura"; nada de branco estourado
   nem preto chapado; fonte do iPhone (SF Pro, SF Mono nos números).

## Arquivos

| Arquivo | O que tem |
|---|---|
| `app/index.html` | Casca do PWA (meta tags, theme-color, manifest) |
| `app/app.js` | Tudo da interface: login, telas (Início, Lives, Estatísticas, Recompensas), janelas (prints, live, meta, relatório), animações |
| `app/style.css` | Visual (tema **Esmeralda**). Regras novas vão no fim do arquivo e sobrescrevem as antigas |
| `app/tiktok.js` | Leitura do texto dos prints: `parseTikTok` (live), `parseWeekly` (Upcoming rewards), `isMonthPrint`/`parseMonth`/`fixMonth` (resumo do mês e Viewer insights) |
| `app/ocr.js` | Leitura das imagens no próprio iPhone com Tesseract.js 5.1.1 (contraste por faixas, linhas remontadas pela posição, ponto decimal, bolinhas laranjas da liga) |
| `app/rewards.js` | Regras de pagamento e contas: `ledger` (saldo), `monthEarned`, `limitFor`, `LIMIT_TIERS`, `LIFETIME` (acumulado desde nov/2023) |
| `supabase/schema.sql` + `supabase/migrations/` | Tabelas (todas já aplicadas no Supabase do Galli até a 006) |
| `design/preview.html` | Prévia de design (base das propostas) |
| `.claude/skills/` | Skills de design instaladas: emil-design-eng, animate, mobile-native, design-taste-frontend, ui-ux-pro-max, mobile-design |

## Banco (Supabase)

- `lives` — uma linha por live (data, título em MAIÚSCULAS, duração, diamantes, recompensas, views, espectadores, pico, seguidores, presenteadores, comentários, compartilhamentos, curtidas…)
- `withdrawals` — saques: `date`, `amount_usd` (valor que sai do TikTok, antes da taxa), `rate_brl`, `method` (payoneer|pix), `bank` (inter|nubank)
- `reward_snapshots` — print de "Upcoming rewards": disponível, a receber, semana, diamantes da semana, % semanal, liga, dias de liga
- `settings` — último limite salvo (o limite agora é automático pelo ganho do mês anterior)
- `goals` — metas: `month = 'AAAA-MM'` (meta do mês) ou `month = 'total'` (meta do acumulado, ex.: 100 mi)
- `month_summaries` — resumo do mês vindo dos prints do Overview (`data` jsonb: totais, período, gênero, idade, países, "viewers from videos")
- `video_posts` — quantos vídeos foram postados em cada dia (`date`, `count`; gravar de novo substitui) — migração 006

## Regras de pagamento do TikTok (usadas no app)

- 1 diamante = US$ 0,01. Por live até 40% (20/30/35/38% por duração + 2% com 5 novos seguidores).
- Semanal de 6% a 13% (dias válidos 6/8%, fãs ativos 1/1,5/2%, liga 1% ou 3%). Cenário comum: 40% + 11% = 51%.
- Semana de segunda a domingo; vira na **segunda à 1h** (o semanal cai no saldo nessa hora).
- Saque: taxa US$ 3 (Payoneer e Pix), mínimo US$ 9. Recebido = (sacado − 3) × cotação.
- Limite diário de saque = tabela `LIMIT_TIERS` aplicada ao ganho do mês anterior.
- Cotação: AwesomeAPI (reserva: PTAX do Banco Central); dólar de saque = o do último saque (sem saque: comercial − R$ 0,18).

## Cuidados conhecidos

- **Leitura dos prints (OCR):** o leitor erra de jeitos previsíveis — perde o ponto ("4.1K" → "41K"), troca letras por números ("S3h", "O0m41s"),
  transforma a foto do perfil em lixo antes do título. Já há correções em `tiktok.js` (`fixMonth`, `cleanTitle`, `pctOk`…).
  Resumo do mês (nov/2026): "USD7.1K" lido como "USD71K" fazia o `fixMonth` recalcular os diamantes (deu 14–16M). Agora o ponto
  perdido é tratado como número 10× **maior** (corrige o que inchou: recompensas ou diamantes); "26 9K"/"26. 9K" = 26.9K;
  "Om33s" = 0m33s; "%" lido como "9" ou "0," ("5%"→"59", "22%"→"2920,") vira palpite resolvido pela soma de 100%
  (`ages_guess`, `countries_guess`); "United States of America" = United States. A tela do resumo avisa (`.m-warn`) quando os
  diamantes ficam muito longe das lives registradas no mês. E `summaryOf` ignora diamantes/recompensas de um resumo salvo
  que seja impossível perto das lives (rende 3× mais por hora que elas, ou 5× o total com 8+ lives): um erro antigo salvo
  não estraga Lives/Estatísticas/Carreira.
  **Dez/2026 — segunda leitura:** nos prints do resumo, `rereadValues` (`ocr.js`) lê cada valor de novo, sozinho e só com os
  caracteres possíveis, e confere as porcentagens medindo a barra azul (`barPct`); `NO_POINT` aceita "USD71K". `mergeMonth`
  (`tiktok.js`) junta os prints por maioria, completa pares que somam 100% e devolve `doubts` (campos marcados em vermelho na
  conferência) e `mixed` (prints de meses diferentes: não deixa salvar). Testado com os prints de nov e dez em 8 variações de
  tamanho/qualidade: todos os campos certos.
  **Mesma conta em todas as telas:** `monthStats` = resumo + lives depois do fim do período do print; se a diferença para a soma
  das lives cabe no arredondamento do TikTok, vale a soma exata das lives. Início, Lives, Estatísticas e `monthGems` usam ela.
  Para depurar, rode o `ocr.js` de verdade no Chromium do Playwright com o tesseract.js do npm (o jsdelivr é bloqueado aqui):
  `npm i tesseract.js@5.1.1 @tesseract.js-data/eng` e redirecione `cdn.jsdelivr.net/npm/<pacote>/<arquivo>` para o node_modules.
- Uma live do mesmo dia do print de Upcoming rewards não soma de novo no saldo (o print já inclui).
- Mês em andamento compara com o mês anterior só até o mesmo dia.
- Respeitar `prefers-reduced-motion` em toda animação; área de toque ≥ 44px.

## Onde paramos

- No app (publicado): tema Esmeralda, barra de abas presa ao rodapé com destaque verde-limão que desliza,
  resumo do mês e "Seu público", "Vindos dos vídeos", estatísticas novas (melhor dia, duração ideal, calendário,
  títulos, 6 meses), saque Payoneer/Pix, relatório pro contador.
- **Início com o arco de luz (dez/2026, aprovado e publicado):** `renderHome` em `app.js`, estilos `hm-*` no fim de `style.css`.
  Topo verde fundo com luz que se move, preso (`sticky`) enquanto a folha sobe por cima; arco grosso com escala e reflexo
  (`goalArc`, `arcPt`, animado por `lxAnim`), faixa de vidro com saldo/lives/horas, frase do mês, cartões Disponível para sacar
  (botão Sacar leva a Recompensas → Registrar saque), Semanal, Dólar e Carreira, comparativos com linha de tendência
  (`sparkline`, a partir de 4 lives) e últimas lives. Ao rolar, desce a barrinha `hm-mini` com total, % e Prints.
  **Laranja só** na melhor live do mês, no "esperado para hoje" e no **cartão da Carreira, inteiro em cobre** (pedido dele). Recorde da carreira não existe, faltam dados.
  A barra de abas agora mostra o nome das 4 abas.
- **Carreira no estilo do arco de luz (dez/2026, aprovada e publicada):** `renderCareer`, rota `career`, abre pelo cartão do Início, estilos `hy-*` no fim
  de `style.css`. Topo com a **trilha de luz** (`careerTrail`, animada por `trailAnim`) que sobe e engrossa de nov/2023 até a meta do acumulado; tocar num
  marco troca o número grande (já passou / quanto falta e mês previsto), tocar de novo volta. Cartão em cobre "Chegada aos X" com o **"e se você fizer por
  mês"** (barra de arrastar, usa `lifeForecast`), próximos marcos redondos, ritmo (últimos meses × carreira toda), mês a mês (`hsBars`) e melhores meses.
  Ano a ano e datas dos marcos antigos não aparecem porque não há histórico mês a mês antes do app (só o total em `LIFETIME`).
- **Lives no estilo do arco de luz (dez/2026, aprovada e publicada):** `renderLives`, estilos `hl-*` no fim de `style.css`. Topo verde fundo com troca
  de mês, total e calendário (começa no domingo; cor do dia mais fraco ao mais forte, melhor dia em cobre; **tocar num dia mostra o total dele** e
  "Abrir live"). Folha: frase do mês, cartão "Melhor do mês" inteiro em cobre, comparativo em lista e lives **em semanas que abrem e fecham**
  (o que ele mais gostou; `state.lweeks` guarda as abertas), ou por diamantes / por hora. Tocar numa live abre a edição; só o cartão da melhor abre a
  **página da live** (`renderLive`, rota `live`, `state.liveId`). A barrinha `hm-mini` também aparece aqui, com troca de mês. `pinHero` faz o topo
  mais alto que a tela rolar até o fim antes de prender. `DEEP` = telas que já usam o verde mais fundo.
- **Estatísticas no estilo do arco de luz (dez/2026, aprovada e publicada):** `renderStats`, estilos `hs-*` no fim de `style.css`. Topo com a previsão do
  mês e a **curva do mês** (`monthCurve`: diamantes somados dia a dia, mês anterior atrás, previsão pontilhada; arrastar o dedo mostra o total até o
  dia, tocar no mesmo dia volta). Folha: frase do mês, **Semana a semana** (`weeksCard`: 6 semanas inteiras, de segunda a domingo, mesmo quando pegam dois
  meses; na Lives a semana mostra só os dias do mês), sequência em cobre com o foguinho (`streakCard`), cartão Seus vídeos e abas Público / Engajamento /
  Ritmo (`statsPane`, `state.stab`). `hsBars` = barras que respondem ao toque (semanas e melhor dia da semana).
- **Recompensas no estilo do arco de luz (dez/2026, aprovada e publicada):** `renderRewards`, estilos `hw-*` no fim de `style.css`. Topo com o **caminho do
  dinheiro** (a receber → disponível → na sua conta; tocar numa parada troca o número grande, `state.rstop`; a linha enche conforme a semana passa).
  **Registrar saque é uma janela** (`openWithdraw`), aberta pelo botão do topo, pela barrinha `hm-mini` e pelo Sacar do Início (`state.toWithdraw`); o atalho
  "Tudo/Máximo" respeita saldo, limite do dia e teto de US$ 2.500 do Pix. Abas `state.rtab`: Saldo (saques no cartão em cobre, com relatório do contador),
  Missões (semanal em 13 quadradinhos, liga corrigível, simulador com barra), Limite e Regras (abrem e fecham).
- **Seus vídeos no estilo do arco de luz (dez/2026, aprovada e publicada):** `renderVideos`, rota `videos`, abre pelo cartão abaixo da sequência na
  Estatísticas, estilos `hv-*` no fim de `style.css`. Topo com 7 dias e uma telinha por vídeo (`videoDays`; tocar no dia escolhe onde gravar,
  `state.vdate`; setas voltam 7 dias, `state.vpage`; "Últimos 7 dias" abre o calendário), − / + e Gravar (substitui o número do dia e volta a zero),
  Apagar (grava 0). Folha: cartão em cobre "Vieram dos seus vídeos" (compara **por dia**), "Vídeo ajuda a live?" (lives com vídeo no dia ou na véspera ×
  sem, desde o 1º registro; abaixo de 5% diz "quase igual"), vídeos × diamantes por semana (toque na barra) e mês a mês. `videoMonth` conta os dias só
  desde o primeiro registro. "Vindos dos vídeos" saiu da aba Público.
- **Animação ao rolar** (`reveal`/`REVEAL`): cada cartão aparece com fade em cascata; as linhas de dentro entram uma por uma
  (`--r`) e os gráficos só se formam quando o cartão aparece (`.reveal.in`). Rolada rápida não deixa nada escondido.
- **Pílula flutuante de voltar** (`backPill`, `BACK`): só nas páginas extras (Carreira → Início, página da live → Lives);
  aparece quando o botão do topo sai da tela.
- **Barra de status:** `black-translucent` + faixa esmeralda fixa atrás do relógio (`#app::before`, altura do safe-area).
  Cuidado: a classe `top` é do cabeçalho antigo e fica escondida nas telas novas (`body.luxe .top`); não usar esse nome.
- **Números grandes com K e M no app inteiro** (`compact`, `mil1`, `goalLabel`, `usdK`): 1,96M, 59,6K, US$ 7,8K.
- Prévia: `design/preview.html` (telas "✦ Início · Redesign total", "✦ Carreira · tela nova", "✦ Lives · A/B/C", "✦ Lives · Página da live", "✦ Estatísticas · A/B/C", "✦ Estatísticas · Seus vídeos").
- **Em andamento (dez/2026): repaginação do app**, pedida pelo Galli ("mais organizado, mais bonito, mais tecnológico"). O Início está
  pronto (prévia em `design/v3.html`). **Lives aprovada e
  publicada** no mesmo estilo (prévia em `design/v4.html`, que é o próprio app com dados de exemplo).
  **Estatísticas aprovada e publicada** (prévia em `design/v5.html`). 
  **Recompensas aprovada e publicada** (prévia em `design/v6.html`).
  **Carreira aprovada e publicada** (prévia em `design/v7.html`).
  **Seus vídeos aprovada e publicada** (prévia em `design/v8.html`).
  **Página da live: prévia feita, esperando ele aprovar** (`design/v9.html`; mudanças prontas em `design/live.patch`, aplicar com `git apply`; estilos `hz-*`).
  Topo com o **palco** (`liveStage`): cada luz é uma live do mês, a acesa é a da página; tocar ou arrastar compara com outra live. Recompensa em cobre,
  comparada à média, quem passou pela live, engajamento e lives com o mesmo título. Ao publicar, tirar os estilos antigos `ls-*`/`ld-*`/`nx-*` que ninguém
  mais usa (conferir antes: `ld-note` ainda é da Estatísticas). Artifact: https://claude.ai/artifact/ErNwg7stZob5dALDkS5K6t
  Com ela, a repaginação termina. A ideia do mês como onda de som, com cores chapadas e sem o arco (`design/v2.html`), foi
  **rejeitada**: não voltar para o visual chapado.
