# Identidade do Acanto

O nome vem da folha de acanto, o ornamento mais conhecido de William Morris. A referência são os livros da Kelmscott Press (1891): uma inicial ornamentada e o texto limpo.

- **Um só ornamento:** o ramo de folhas. Com a inicial "A", está no ícone, na entrada, na biblioteca vazia e no alto da barra lateral; sozinho, gravado no canto de cada pasta e na folha que faz as vezes de capa. No leitor não há ornamento.
- **Desenho próprio:** `scripts/make-icons.mjs` gera os ícones, `src/ui/acanto.svg` e `src/library/sprig.ts`. O iPad só troca o ícone ao reinstalar o app: se ele mudar, mude também o nome dos arquivos.
- **Barra lateral:** Início, Recentes, Favoritos, as pastas e Ajustes. Aberta com o iPad deitado e fechada em pé; cada posição lembra a escolha. No iPhone abre por cima. Usa o mesmo papel do resto e só uma linha a separa, por causa do topo do iPad.
- **Pastas:** desenho de pano tingido, com cor e ícone à escolha. A cor vai também para o Google Drive (que usa a mais próxima da paleta dele); o ícone fica só no app. São o único ponto de cor forte da biblioteca: botões e textos em volta ficam quietos.
- **Início:** com uma pasta só no app, ela é o próprio início, com as subpastas e os PDFs soltos à vista. Com várias, cada uma é uma região.
- **Mudanças no Drive:** criar pasta, renomear pasta ou PDF e mudar a cor, só dentro das pastas escolhidas e com internet na hora. Mover e apagar não existem no app.
- **Capas** são a primeira página do PDF.
- **Abas**: na própria faixa do topo, sem segunda barra, com o botão de Início antes e o "+" logo depois. A da frente é uma folha; as outras, só o nome. No iPhone, um PDF só aparece como título. Só o PDF da frente ocupa memória.

O nome antigo (Margem) continua nas chaves internas (`margem.settings.v2`) e em anotações já gravadas. Não troque: as preferências se perderiam.

## Cores

| Nome | Claro | Escuro | Uso |
|---|---|---|---|
| Papel | `#fafbf9` | `#12181f` | fundo de todas as telas |
| Verde | `#23503f` | `#93c5a4` | ação, ferramenta ativa |
| Vivo | `#2a7d45` | `#62cf83` | tudo sincronizado |
| Garança | `#a3333d` | `#ec8a90` | erro, apagar |
| Gualda | `#76590c` | `#e3bb55` | atenção, conectar (favorito: `#d8a62a`) |

O papel está em três lugares: `--bg` em `src/styles.css`, `#topo` e `theme-color` em `index.html`. Todo texto tem contraste de pelo menos 4,5:1. As cores das canetas e dos grifos não seguem esta paleta. A página do PDF é sempre branca.

## Letras

Goudy Bookletter 1911 (licença OFL, 26 KB, em `src/ui/fonts`) no nome, nos títulos e nos nomes das pastas. O resto usa a letra do sistema.

## Regras

- **Topo do iPad:** o elemento `#topo` do `index.html` define a cor do topo. Sem ele, o iPadOS desenha um desfoque sobre o app. Ele fica fora do `#root` e nunca é escondido, movido, animado ou trocado. O fundo de toda tela é a mesma cor dele. A página não rola: só as áreas internas.
- Nada de `backdrop-filter`.
- Animação só em resposta a um toque, até 200 ms, com `transform` e `opacity`. A única contínua é a rodinha, enquanto sincroniza.
- Alvos de toque de 44 px.
- **Barra de ferramentas:** solta, encaixa em oito lugares (`src/viewer/dock.ts`) e nunca cobre o rodapé nem a rodinha. Não muda durante o traço.
- **Rodapé do leitor:** aparece ao rolar e some em 2 s, para não cobrir o texto.
- **Rodinha:** no leitor fica pequena, e só cresce para pedir algo; verde só com tudo confirmado no Drive. A cor vem sempre com uma forma e um rótulo.
- Frases normais, sem caixa alta e sem emojis. "No Drive" só depois da confirmação do Drive.
