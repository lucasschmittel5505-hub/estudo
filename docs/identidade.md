# Identidade do Margem

Nos livros da Kelmscott Press (William Morris, 1891), o ornamento mora na margem e o texto fica limpo. O app segue a mesma regra.

- **Um só ornamento:** a faixa de salgueiro, na borda da biblioteca e na tela de entrada. O ícone usa o mesmo ramo. No leitor não há ornamento.
- **Desenho próprio:** `scripts/make-icons.mjs` gera os ícones; com `--faixa`, refaz também `src/ui/willow.svg`. A cor vem do CSS.
- **Pastas** são lombadas de livros em tecido. **Capas** são a primeira página do PDF, ou uma folha de rosto com o título.

## Cores

| Nome | Claro | Escuro | Uso |
|---|---|---|---|
| Papel | `#fafbf9` | `#12181f` | fundo |
| Mesa | `#e6e9e4` | `#0a0f14` | atrás do PDF |
| Índigo | `#1f3a5f` | `#8fb3dc` | ação, ferramenta ativa |
| Salgueiro | `#47694a` | `#8fb88c` | guardado, sincronizado |
| Garança | `#a3333d` | `#ec8a90` | erro, apagar |
| Gualda | `#d8a62a` | `#d8a62a` | favorito, atenção |

Todo texto tem contraste de pelo menos 4,5:1. As cores das canetas e dos grifos não seguem esta paleta. A página do PDF é sempre branca.

## Letras

Goudy Bookletter 1911 (licença OFL, 26 KB, em `src/ui/fonts`) só na marca, nos títulos e nas lombadas. O resto usa a letra do sistema.

## Regras

- Nada de `backdrop-filter`. Toda tela tem no topo um elemento `position: fixed`, opaco e na largura toda (`TopStrip`, a barra do leitor ou `.reader-strip`). Sem isso o iPadOS desenha um desfoque sobre os botões. Fundos de janelas e menus começam abaixo dessa faixa.
- Animação só em resposta a um toque, até 200 ms, com `transform` e `opacity`.
- Alvos de toque de 44 px (40 px só na barra do leitor no iPhone).
- Frases normais, sem caixa alta e sem emojis. "No Drive" só depois da confirmação do Drive.
