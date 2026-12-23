# Identidade do Acanto

O nome vem da folha de acanto, o ornamento mais conhecido de William Morris. A referência são os livros da Kelmscott Press (1891): uma inicial ornamentada e o texto limpo.

- **Um só ornamento:** o ramo de folhas. Com a inicial "A", está no ícone, na entrada, na biblioteca vazia e no alto da barra lateral; sozinho, gravado nas pastas, na capa dos cadernos e na folha que faz as vezes de capa. No leitor não há ornamento, só a fita da página marcada.
- **Plantas das matérias:** seis variações do ramo, no mesmo traço (folha cortada pela nervura, uma cor só, clara e translúcida sobre o pano): dedaleira, eucalipto, camomila, ginkgo, romã e papoula. O nome da pasta sugere a planta (`src/library/plants.ts`) e o usuário troca em Aparência. Só no canto das pastas. Planta nova nasce em `scripts/make-icons.mjs`, nunca de um desenho pronto.
- **Desenho próprio:** `scripts/make-icons.mjs` gera os ícones, `src/ui/acanto.svg`, `src/library/sprig.ts` e `src/library/plantPaths.ts`. O iPad só troca o ícone ao reinstalar o app: se ele mudar, mude também o nome dos arquivos.
- **Barra lateral:** Início, Recentes, Favoritos, as pastas e Ajustes. Aberta com o iPad deitado e fechada em pé; cada posição lembra a escolha. No iPhone abre por cima. Usa o mesmo papel do resto e só uma linha a separa, por causa do topo do iPad.
- **Pastas:** desenho de pano tingido, com cor e ícone à escolha. A cor vai também para o Google Drive (que usa a mais próxima da paleta dele); a planta e o ícone ficam só no app. Pastas e cadernos são os pontos de cor forte da biblioteca: botões e textos em volta ficam quietos.
- **Início:** com uma pasta só no app, ela é o próprio início, com as subpastas e os PDFs soltos à vista. Com várias, cada uma é uma região. Voltar sobe um nível.
- **Uma ação principal por tela:** "Novo" na biblioteca, as ferramentas no leitor. O que se usa pouco fica nos três pontos.
- **Mudanças no Drive:** criar pasta e caderno, renomear pasta ou PDF e mudar a cor, só dentro das pastas escolhidas. Pasta nova, nome e cor pedem internet; o caderno nasce no aparelho e sobe depois. Nome novo aparece na hora e volta se o Drive recusar. Mover e apagar não existem no app.
- **Capas** são a primeira página do PDF, com um fio na cor da pasta embaixo. O mesmo fio está na aba.
- **Fita marcadora:** na cor da pasta. Na capa, desce conforme a leitura e encontra o fio no fim; na página marcada, cai no canto da folha.
- **Cadernos:** livro antigo de pano, com lombada, nervos, o ramo gravado e o título numa etiqueta. As medidas estão em `src/notebook/cover.ts` e servem à tela e ao PDF. Na biblioteca o título é sempre o nome de agora; a etiqueta impressa no PDF guarda o nome de quando ele foi criado. Caderno não tem fita de leitura.
- **Abas**: na própria faixa do topo, sem segunda barra, com o botão de Início antes e o "+" logo depois. A da frente é uma folha; as outras, só o nome. No iPhone, um PDF só aparece como título. Além do PDF da frente, até três abas ficam abertas por trás (400 MB somados), para a volta ser na hora; ao sair do app, as maiores que 60 MB são soltas.

O nome antigo (Margem) continua nas chaves internas (`margem.settings.v2`) e em anotações já gravadas. Não troque: as preferências se perderiam.

## Cores

| Nome | Claro | Escuro | Uso |
|---|---|---|---|
| Papel | `#fafbf9` | `#12181f` | fundo de todas as telas |
| Verde | `#23503f` | `#93c5a4` | ação, ferramenta ativa |
| Vivo | `#2a7d45` | `#62cf83` | tudo sincronizado |
| Garança | `#a3333d` | `#ec8a90` | erro, apagar |
| Gualda | `#76590c` | `#e3bb55` | atenção, conectar (favorito: `#d8a62a`) |

O papel está em três lugares: `--bg` em `src/styles.css`, `#topo` e `theme-color` em `index.html`. Todo texto tem contraste de pelo menos 4,5:1. As cores das canetas e dos grifos não seguem esta paleta. A página do PDF mantém as cores dela, a não ser com o papel noturno.

## Papel noturno

Papel `#1e252d`, tinta `#e2ded4`. Desligado de fábrica, porque letra escura em papel claro ainda se lê melhor; liga nos três pontos do leitor. Muda só a tela: o PDF, a cópia compartilhada e as cores gravadas das canetas ficam iguais.

- A claridade se inverte e o matiz fica: texto vermelho continua vermelho.
- Fotos e exames não mudam; figura em fundo branco só perde um pouco do brilho. Página escaneada escurece inteira. Página que já é escura ou colorida fica como está.
- A conversão acontece uma vez, quando a página é desenhada (`src/viewer/nightPaper.ts`). Nada de filtro sobre a página durante a rolagem ou a escrita. As miniaturas do painel não se invertem, só perdem brilho.

## Letras

Goudy Bookletter 1911 (licença OFL, 26 KB, em `src/ui/fonts`) no nome, nos títulos e nos nomes das pastas. O resto usa a letra do sistema.

## Regras

- **Topo do iPad:** o elemento `#topo` do `index.html` define a cor do topo. Sem ele, o iPadOS desenha um desfoque sobre o app. Ele fica fora do `#root` e nunca é escondido, movido, animado ou trocado. O fundo de toda tela é a mesma cor dele. A página não rola: só as áreas internas.
- Nada de `backdrop-filter`.
- Animação só em resposta a um toque, até 200 ms, com `transform` e `opacity`. A única contínua é a rodinha, enquanto sincroniza.
- **Abrir um PDF:** a capa cresce em 200 ms até o lugar da página, que já abre por baixo. É só um enfeite: se falhar, o PDF abre igual.
- Alvos de toque de 44 px.
- Palavra comprida quebra com hífen (`soft` em `src/library/model.ts`), nunca na última letra.
- **Barra de ferramentas:** solta, encaixa em oito lugares (`src/viewer/dock.ts`) e nunca cobre o rodapé nem a rodinha. A ponta da caneta e do marca-texto tem a cor em uso. Fica clara enquanto a caneta escreve e volta 1 s depois, ou ao toque.
- **Rodapé do leitor:** aparece ao rolar e some em 2 s, para não cobrir o texto.
- **Rodinha:** no leitor fica pequena, e só cresce para pedir algo; verde só com tudo confirmado no Drive. A cor vem sempre com uma forma e um rótulo.
- Frases normais, sem caixa alta e sem emojis. "No Drive" só depois da confirmação do Drive.
