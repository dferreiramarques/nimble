# CLAUDE.md — nimble (a Casca)

`nimble.monco.io` é a **Casca**: o hub dos projectos integrados monco. Especificação em `nimble-suite/docs/metodo-operacional.md` e `nimble-suite/docs/esquema-projecto.md`.

## O que é
- Login **conta monco** (link mágico por email, só `@monco.io`) → lista de projectos → projecto com **Canvas** (bootstrap canvas), **Equipa** (papéis + alocação), **Acesso** (dono/editor/leitor) e **Apps** (atalhos + exportação).
- Os dados vivem no Supabase **`monco`** (ref `lnvnfksaoirhpgdmxdpn`), uma **fatia por app**; a Casca escreve só a fatia `casca`. Escrita só pela RPC `gravar_fatia` (versão lida → conflito com aviso). RLS faz a segurança; o browser fala directamente com o Supabase.
- `app/` é a app (Node puro, **sem dependências**, Railway). `arquivo/` guarda a direcção antiga («um ficheiro, abas») — não mexer.

## Comandos
```bash
cd app
node --test                                   # modelo, cliente Supabase (fetch falso), servidor
node server.js                                # http://localhost:3000 contra o Supabase real
# local sem contas reais:
node dev/supabase-falso.js 54399
SUPABASE_URL=http://127.0.0.1:54399 SUPABASE_KEY=falsa PORT=5182 node server.js
# entrar: pedir o link na página, depois abrir http://127.0.0.1:54399/falso/entrar
```

## Estrutura (`app/`)
- `server.js` lista fechada de ficheiros, CSP por página, `/config.js` (URL + chave publicável e URLs das apps monco — `VEREDICTO_URL`, `TASKBOARDS_URL`, `ROADMAPS_URL` —, por env)
- `casca.html` · `casca.css` (tokens Aura, acento laranja) · `js/theme.js` (chave `monco-theme`, partilhada)
- `js/supa.js` cliente mínimo Auth + REST (refresh automático, 401 → refresh e repete) · `js/casca-modelo.js` limpeza da fatia `casca`, avisos, completude, exportação · `js/casca.js` interface
- `js/monco-barra.js` + `monco-barra.css` a barra de apps `[C] | [D][R][T][V]`: **cada app tem uma cópia** (ao mudar o original, copiar de novo). Todas as ligações passam pela Casca (`/app?ir=<app>&projecto=<id>&tema=<t>`): a Casca guarda a sessão completa e entrega a cada app só um **token de acesso** no `#hash` (`CascaModelo.urlComSessao`); a app volta à Casca quando ele está a expirar. As apps nunca têm o refresh_token. Para uma app ganhar modo monco: pôr `monco: true` em `monco-barra.js` (e copiar).
- `dev/supabase-falso.js` Supabase em memória que imita as regras do esquema (não é servido); corre o `nucleo.mjs` verdadeiro da função `extrair-pitch` com um Claude de mentira («RECUSA» no pitch → recusa; `--sem-chave-monco`)

## IA (`../supabase/`)
- `functions/extrair-pitch/` edge function: `index.ts` (Deno, SDK `npm:@anthropic-ai/sdk@1`) + `nucleo.mjs` (a lógica, testada em `app/extrair-pitch.test.js`). Confirma conta @monco.io e acesso dono/editor à casca, usa a chave da conta (Vault, RPC `chave_ia_de`, só service role) ou `ANTHROPIC_API_KEY` (segredo da função), pede ao `claude-opus-5-5` com esquema fixo e devolve a proposta limpa. **Nunca grava.** Publicar: deploy da pasta (MCP ou `supabase functions deploy extrair-pitch`).
- `migrations/` o SQL aplicado ao projecto `monco` por esta app.
- A Casca (`vistaProposta`) mostra a proposta campo a campo: listas juntam-se, texto e tipo substituem, papéis entram na equipa como «por atribuir»; tudo fica por gravar.

## Regras
1. **Claro/escuro só trocam cores** (teste falha se `[data-theme]` tiver não-cor). Comparar estilos calculados nos dois temas ao mexer na UI.
2. Texto do utilizador por `textContent`/`value`; nunca `innerHTML` com dados.
3. **Sem scripts nem `style=""` inline** (CSP; testes). Larguras dinâmicas via CSSOM (`el.style.x`), que a CSP permite.
4. **Nunca confiar no que vem da base**: tudo passa por `CascaModelo.limparCasca()`.
5. Ficheiro novo servido → acrescentar à lista `FILES` do `server.js`.
6. A chave publicável e o URL do Supabase não são segredos; a service role **nunca** entra neste repo.
7. 375 px sem scroll horizontal. UI em PT-PT.

## Falta
modo monco nas outras apps (Veredicto — fatia 2 —, Taskboards — fatia 3 — e Roadmaps — fatia 4 — já têm; Diagramico a seguir) · SMTP próprio no painel (Auth já configurada: URLs, hook @monco.io) · segredo `ANTHROPIC_API_KEY` na função `extrair-pitch` (opcional: sem ele, só quem guardar a sua chave usa a IA).

## Estilo
Responder ao director em português, conciso. Commit e push só quando pedido. Verificar UI no browser (preview) contra o Supabase falso.
