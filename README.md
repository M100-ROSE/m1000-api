# ⚡ m1000-api — Plataforma M-1000 (API completa)

> **Node + Fastify 5 + SQLite (`node:sqlite`) + JWT HS256** — uma única API REST com
> **cinco domínios** integrados: autenticação, estoque, tarefas, biblioteca/empréstimos e finanças,
> mais um painel consolidado. Evolução dos projetos `fastify-estoque`, `flask-biblioteca` e
> `dotnet-tarefas` em uma plataforma só, com banco SQLite persistente.

## 🚀 Como rodar

```bash
npm install
npm start          # http://localhost:3000 (banco em m1000.db)
npm test           # suíte node:test (app via app.inject, sem abrir porta)
```

Login inicial (seed): `admin` / `m1000senha` — ou registre seu usuário em `POST /auth/registrar`.

Saída real da suíte de testes (`npm test`, via `app.inject`, sem abrir porta):

```
▶ finanças
  ✔ registra entradas/saídas e resume saldo, categorias e meses
▶ painel
  ✔ agrega os cinco domínios em um resumo só
ℹ tests 9
ℹ suites 6
ℹ pass 9
ℹ fail 0
```

```bash
TOKEN=$(curl -s -X POST localhost:3000/auth/login -H 'Content-Type: application/json' \
  -d '{"usuario":"admin","senha":"m1000senha"}' | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>console.log(JSON.parse(d).token))")
curl localhost:3000/painel/resumo -H "Authorization: Bearer $TOKEN"
```

## 🧩 Domínios

| Domínio | Recursos principais |
|---|---|
| **Auth** | Registro (409 se duplicado, senha ≥ 6), login JWT, rotas protegidas por `preHandler` |
| **Estoque** | CRUD + paginação, estoque mínimo/`baixoEstoque`, movimentações com histórico, resumo, por categoria, CSV (`exportar.csv`, aceita `?categoria=&baixo=`) e importação em lote com relatório de erros |
| **Tarefas** | CRUD persistente com **status** (`pendente/fazendo/concluida`), prioridade, prazo, **etiquetas** (filtro `?tag=`), vencidas, ordenação, `mover`, concluir-todas, apagar concluídas, resumo com contagem por etiqueta |
| **Biblioteca** | CRUD + filtros/ordenação, favorito, concluir com nota 1–5, estatísticas, **meta anual** (`PUT /meta`, `GET /meta/:ano`) |
| **Empréstimos** | Emprestar (`{pessoa, dias}` ou data prevista; 409 se já emprestado), devolver (aceita data retroativa), listar `?ativos=&atrasados=` com `diasAtraso`; livro emprestado não pode ser removido |
| **Finanças** | Transações entrada/saída em centavos, CRUD completo, filtros por tipo/categoria/mês/busca, resumo com saldo, **por categoria** e **série mensal (6 meses)** |
| **Painel** | `GET /painel/resumo` agrega estoque, tarefas, biblioteca, empréstimos e finanças em uma chamada |

## 📡 Endpoints (resumo)

```
GET  /saude                              POST /auth/registrar | /auth/login
GET/POST/PUT/DELETE /componentes         POST /componentes/:id/movimentar
GET  /componentes/:id/movimentacoes      GET  /componentes/exportar.csv
POST /componentes/importar               GET  /estoque/resumo | /categorias
GET/POST/PUT/DELETE /tarefas             POST /tarefas/:id/mover
POST /tarefas/concluir-todas             DELETE /tarefas/concluidas
GET  /tarefas/resumo
GET/POST/PUT/DELETE /livros              POST /livros/:id/concluir | /favoritar
POST /livros/:id/emprestar | /devolver   GET  /emprestimos | /estatisticas
PUT  /meta                               GET  /meta/:ano
GET/POST/PUT/DELETE /transacoes          GET  /financas/resumo?mes=yyyy-mm
GET  /painel/resumo                      GET  /auditoria (admin)
GET  /relatorios/estoque-baixo?limite=N
```

Tudo (exceto `/saude` e `/auth/*`) exige `Authorization: Bearer <token>` (401 sem/inválido).
Erros de negócio voltam como `{ erro: "..." }` com o status HTTP adequado (400/404/409).

## ✨ Novidades

### 1. Paginação e ordenação nas listagens

Todas as listagens (`/componentes`, `/tarefas`, `/livros`, `/emprestimos`, `/transacoes`)
aceitam `?pagina=1&porPagina=20` (padrão: página 1, 20 itens; **teto de 100** por página) e
`?ordenar=campo` (crescente) ou `?ordenar=-campo` (decrescente). A resposta mantém a chave atual
de itens (`tarefas`, `livros`, `componentes`…) e adiciona os metadados ao lado:
`{ tarefas: [...], total, pagina, porPagina }`.

Campos ordenáveis (nomes da resposta da API): componentes — `nome`, `categoria`, `quantidade`,
`precoCentavos`, `estoqueMinimo`, `localizacao`; tarefas — `titulo`, `descricao`, `status`,
`prioridade` (legado: Alta→Baixa; `-prioridade` inverte), `prazo`/`dataLimite`, `criadaEm`;
livros — `titulo`, `autor`, `ano`, `genero`, `paginas`, `nota` (o parâmetro legado
`?ordem=desc` continua valendo); empréstimos — `dataEmprestimo`, `dataDevolucaoPrevista`,
`pessoa`, `livroTitulo`, `diasAtraso`; transações — `descricao`, `tipo`, `valorCentavos`,
`categoria`, `data`, `criadaEm`. Campo inválido retorna `400 { erro }`.
Compatibilidade: em `/componentes`, `?limite=&deslocamento=` continuam aceitos (sem
pagina/porPagina) e a resposta segue com `limite`/`deslocamento` além de `pagina`/`porPagina`.

```bash
curl "localhost:3000/tarefas?pagina=2&porPagina=10&ordenar=-titulo" -H "Authorization: Bearer $TOKEN"
curl "localhost:3000/componentes?ordenar=quantidade&porPagina=50" -H "Authorization: Bearer $TOKEN"
```

### 2. Auditoria (`log_auditoria`)

Toda mutação bem-sucedida (`POST`/`PUT`/`DELETE` com 2xx) é registrada automaticamente via hook
`onSend` do Fastify: usuário (do JWT), ação (método), recurso (primeiro segmento da URL, ex.:
`tarefas`), `recursoId` (parâmetro `:id` ou id da resposta) e `detalhes` JSON (rota, caminho e
status — nunca o corpo/senha). Falhas (4xx) não são registradas.

`GET /auditoria` é **somente admin** (usuário `admin`; sem token → 401, usuário comum → 403) e
aceita `?usuario=&recurso=&pagina=&porPagina=`, retornando
`{ auditoria: [...], total, pagina, porPagina }` (mais recentes primeiro).

```bash
curl "localhost:3000/auditoria?recurso=tarefas&pagina=1" -H "Authorization: Bearer $TOKEN"
curl "localhost:3000/auditoria?usuario=admin&porPagina=50" -H "Authorization: Bearer $TOKEN"
```

### 3. Relatório de estoque baixo

`GET /relatorios/estoque-baixo?limite=N` (padrão `N=5`, inteiro ≥ 0) lista os componentes com
`quantidade <= limite`, ordenados por estoque ascendente. Resposta:
`{ limite, total, itens: [...], componentes: [...] }` (mesma lista nas duas chaves).

```bash
curl localhost:3000/relatorios/estoque-baixo -H "Authorization: Bearer $TOKEN"
curl "localhost:3000/relatorios/estoque-baixo?limite=10" -H "Authorization: Bearer $TOKEN"
```

## 🗂 Estrutura

```
src/
  server.js      # bootstrap (porta, banco, segredo via env)
  app.js         # buildApp(): rotas dos 5 domínios + painel
  db.js          # schema SQLite + regras de negócio puras por domínio
  auth.js        # JWT HS256 e hash de senha (node:crypto)
test/
  app.test.js    # node:test com app.inject (sem porta real)
  novidades.test.js # paginação/ordenação, auditoria e estoque-baixo
```

Feito por [Kaike Guerlinguer (@M100-ROSE)](https://github.com/M100-ROSE) ·
CI com testes + smoke test do servidor em todo push.
