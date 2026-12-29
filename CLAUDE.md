# mcp-guru — MCP server da API Digital Manager Guru (TypeScript/Node)

Primeiro código do projeto. Diretório `mcp-guru/`; todo comando roda de dentro dele.

```bash
cd mcp-guru
npm install
npm run build        # OBRIGATÓRIO antes de o Claude Code subir o server
npm run dev          # tsx watch
npm test             # vitest run
npm test -- test/domain/money.test.ts     # arquivo único
npm test -- -t "rejects 181 days"         # teste único
npm run typecheck
npm run lint
npm run inspect      # MCP Inspector — lista tools sem token válido
npm run spec:drift   # diff dos specs OpenAPI contra upstream (detecta mudança na API)
npm run codegen      # regenera src/generated/ a partir de spec/
```

Registro (escopo project, só após `npm run build`):

```bash
claude mcp add guru -s project -- \
  /Users/alisson/.local/share/fnm/aliases/default/bin/node \
  "/Users/alisson/Projeto MPN/mcp-guru/dist/index.js"
```

- **Sem `npx`** — mesmo motivo do `mcp-wordpress` (trava no boot, estoura o timeout de 30s).
- `command` usa o alias `default` do fnm, que é symlink estável e **sobrevive a upgrade do node** — diferente do path fixo `v24.14.1` usado pelo `mcp-wordpress`. Vale migrar o wordpress para o mesmo padrão.
- Sem `env` no `.mcp.json`: o server lê `mcp-guru/.env` sozinho via `process.loadEnvFile()`.

Configuração: `cp mcp-guru/.env.example mcp-guru/.env` e preencher `GURU_API_TOKEN` (Guru Admin → Meu Perfil → Tokens API — é o **User** token; o Account Token de Minha Conta → API **não** autentica a API). `.env` é gitignored.

**Mutações** (reembolso, chargeback, cancelar assinatura, anonimizar contato, cupom): registradas mas **desabilitadas no boot** — não aparecem no `tools/list`. Destravar exige `guru_unlock_mutations`, que **sempre pede aprovação no chat** (sobrevive a `bypassPermissions`), abre janela de 15 min e re-trava sozinho. Estado só em memória: reiniciar = travado. Cada mutação ainda exige `confirm: true` após mostrar o payload; reembolso/chargeback/anonimizar exigem digitar o ID de volta. Requer Claude Code ≥ 2.1.199 — abaixo disso **não há gate**.

Plano de referência: `~/.claude/plans/mcp-guru-digital-manager.md`.
