# Acanto

Leitor e caderno de PDFs de estudo para iPad e iPhone, ligado ao Google Drive.
Roda no Safari como app da tela de início (PWA), sem custo.

Versão atual: 1.0 em testes. O número fica em `package.json` e aparece em Ajustes, Sobre.
Cada publicação durante os testes sobe o final (`1.0.0-beta.2`, `beta.3`...); aprovada no iPad, vira `1.0.0`.

## O que o app faz

- Ler: rolagem contínua, pinça, tela cheia com um toque do dedo, última posição lembrada.
- Escrever, grifar (por palavra) e apagar com o Apple Pencil; segurar a caneta endireita a linha.
- Ler no escuro com o papel noturno, que muda só a tela.
- Criar cadernos (PDFs comuns, com capa e papel à escolha) e acrescentar folhas; marcar páginas; compartilhar uma cópia.
- Funcionar sem internet: todo PDF aberto fica no aparelho, e dá para guardar pastas e PDFs inteiros com "Guardar no iPad".
- Sincronizar sozinho com o Drive quando há internet e o app está aberto, juntando mudanças de outros aparelhos.

Visual: ver `docs/identidade.md`.

## Regras fixas

- Nunca apagar arquivos do Drive: o cliente do Drive não tem operação de apagar (há teste para isso).
- Só ler e gravar dentro das pastas escolhidas (`src/repo/scopeGuard.ts`).
- Cópia local até o Drive confirmar o envio; se o PDF mudou no Drive, cria
  `<nome> - conflito.pdf` em vez de sobrescrever (`src/sync/saveService.ts`).

## Estrutura

| Pasta | O que faz |
| --- | --- |
| `src/auth` | Login com o Google por redirecionamento |
| `src/drive` | Chamadas à API do Drive (sem apagar nem mover) |
| `src/repo` | Camada de repositório: biblioteca e trava de pastas |
| `src/storage` | Armazenamento no aparelho (IndexedDB) |
| `src/annotations` | Modelo dos traços e gravação no PDF (pdf-lib) |
| `src/sync` | Salvamento local e envio ao Drive |
| `src/viewer` | Leitor (pdf.js), páginas e caneta |
| `src/library` | Biblioteca, capas e escolha de pastas |
| `src/notebook` | Cadernos: papéis, capa e folhas novas |

## Comandos

```bash
npm install
npm run dev     # servidor local; abra /estudo/?demo para testar sem Google
npm test        # testes automáticos
npm run build   # versão de produção em dist/
```

O ID do cliente OAuth do Google vem da variável `GOOGLE_CLIENT_ID` do repositório
(Settings → Secrets and variables → Actions → Variables). Ele é público por natureza.
