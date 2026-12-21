# Estudo

Leitor e caderno de PDFs de estudo para iPad e iPhone, ligado ao Google Drive.
Roda no Safari como app da tela de início (PWA), sem custo.

## Etapas

1. **Leitor + Drive + salvar ao fechar** (atual): biblioteca espelhando as pastas
   escolhidas, rolagem contínua, zoom com pinça, última página lembrada, caneta
   simples de teste; ao sair do PDF ou do app, os traços entram no PDF original
   como anotações editáveis.
2. Anotação completa (cores, marca-texto, lápis, borracha, laço, texto, formas, apagar riscando).
3. Sincronização contínua.
4. Modo offline e conflitos.

## Regras fixas

- Nunca apagar arquivos do Drive: o cliente do Drive não tem operação de apagar (há teste para isso).
- Só ler e gravar dentro das pastas escolhidas (`src/repo/scopeGuard.ts`).
- Cópia local até o Drive confirmar o envio; se o PDF mudou no Drive, cria
  `<nome> - conflito.pdf` em vez de sobrescrever (`src/sync/saveService.ts`).

## Estrutura

| Pasta | O que faz |
| --- | --- |
| `src/auth` | Login com o Google por redirecionamento |
| `src/drive` | Chamadas à API do Drive (sem apagar) |
| `src/repo` | Camada de repositório: biblioteca e trava de pastas |
| `src/storage` | Armazenamento no aparelho (IndexedDB) |
| `src/annotations` | Modelo dos traços e gravação no PDF (pdf-lib) |
| `src/sync` | Salvamento local e envio ao Drive |
| `src/viewer` | Leitor (pdf.js), páginas e caneta |
| `src/library` | Biblioteca e escolha de pastas |

## Comandos

```bash
npm install
npm run dev     # servidor local; abra /estudo/?demo para testar sem Google
npm test        # testes automáticos
npm run build   # versão de produção em dist/
```

O ID do cliente OAuth do Google vem da variável `GOOGLE_CLIENT_ID` do repositório
(Settings → Secrets and variables → Actions → Variables). Ele é público por natureza.
