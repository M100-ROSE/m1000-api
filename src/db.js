import { DatabaseSync } from 'node:sqlite'
import { hashSenha } from './auth.js'

/**
 * Plataforma M-1000 — banco SQLite (node:sqlite) com cinco domínios:
 * usuários, estoque, tarefas, biblioteca (+empréstimos) e finanças.
 * Erros de negócio são lançados com `erro.status` (HTTP) para a camada HTTP mapear.
 */
export function erroHttp(mensagem, status = 400) {
  const erro = new Error(mensagem)
  erro.status = status
  return erro
}

// ---------------------------------------------------------- paginação/ordenação
function inteiroOuPadrao(valor, padrao) {
  if (valor === undefined || valor === null || valor === '') return padrao
  const numero = Number(valor)
  return Number.isFinite(numero) ? Math.trunc(numero) : padrao
}

/**
 * Normaliza pagina/porPagina (padrão 1/20, teto 100). Compatibilidade:
 * sem pagina/porPagina, aceita limite/deslocamento legados de /componentes.
 */
export function normalizarPaginacao({ pagina, porPagina, limite, deslocamento } = {}) {
  const temPagina = pagina !== undefined && pagina !== null && pagina !== ''
  const temPorPagina = porPagina !== undefined && porPagina !== null && porPagina !== ''
  const temLimite = limite !== undefined && limite !== null && limite !== ''
  const temDeslocamento = deslocamento !== undefined && deslocamento !== null && deslocamento !== ''
  if (!temPagina && !temPorPagina && (temLimite || temDeslocamento)) {
    const porPaginaLegado = Math.min(200, Math.max(1, inteiroOuPadrao(limite, 50)))
    const deslocamentoLegado = Math.max(0, inteiroOuPadrao(deslocamento, 0))
    return {
      pagina: Math.floor(deslocamentoLegado / porPaginaLegado) + 1,
      porPagina: porPaginaLegado,
      limite: porPaginaLegado,
      deslocamento: deslocamentoLegado,
    }
  }
  const paginaOk = Math.max(1, inteiroOuPadrao(pagina, 1))
  const porPaginaOk = Math.min(100, Math.max(1, inteiroOuPadrao(porPagina, 20)))
  return {
    pagina: paginaOk,
    porPagina: porPaginaOk,
    limite: porPaginaOk,
    deslocamento: (paginaOk - 1) * porPaginaOk,
  }
}

/** Envolve uma lista já ordenada: {[chave]: fatia, total, pagina, porPagina}. */
export function paginarItens(itens, consulta = {}, chave = 'itens') {
  const { pagina, porPagina, deslocamento } = normalizarPaginacao(consulta)
  return {
    [chave]: itens.slice(deslocamento, deslocamento + porPagina),
    total: itens.length,
    pagina,
    porPagina,
  }
}

function interpretarOrdenacao(ordenar, camposPermitidos, ordem) {
  if (ordenar === undefined || ordenar === null || ordenar === '') return null
  const texto = String(ordenar)
  let campo = texto
  let direcao = null
  if (texto.startsWith('-')) {
    campo = texto.slice(1)
    direcao = 'desc'
  } else if (texto.startsWith('+')) {
    campo = texto.slice(1)
    direcao = 'asc'
  }
  if (!camposPermitidos.includes(campo))
    throw erroHttp(
      `Campo de ordenação inválido. Use um de: ${camposPermitidos.join(', ')} (prefixe com - para descendente).`,
    )
  return { campo, direcao: direcao ?? (ordem === 'desc' ? 'desc' : 'asc') }
}

function compararValores(a, b) {
  if (a == null && b == null) return 0
  if (a == null) return 1
  if (b == null) return -1
  if (typeof a === 'number' && typeof b === 'number') return a - b
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b)
  return String(a).localeCompare(String(b), 'pt-BR')
}

/**
 * Ordena cópia da lista por ?ordenar=campo ou ?ordenar=-campo.
 * `campos` mapeia nome da API -> propriedade do item ou função (item) => valor.
 */
export function ordenarItens(itens, ordenar, campos, { ordem } = {}) {
  const interpretada = interpretarOrdenacao(ordenar, Object.keys(campos), ordem)
  if (!interpretada) return itens
  const { campo, direcao } = interpretada
  const acessor = campos[campo]
  const sinal = direcao === 'desc' ? -1 : 1
  return [...itens].sort((a, b) => {
    const valorA = typeof acessor === 'function' ? acessor(a) : a[acessor]
    const valorB = typeof acessor === 'function' ? acessor(b) : b[acessor]
    if (valorA == null || valorB == null) {
      const nulos = compararValores(valorA, valorB)
      if (nulos !== 0) return nulos
    } else {
      const cmp = compararValores(valorA, valorB)
      if (cmp !== 0) return cmp * sinal
    }
    return (a.id ?? 0) - (b.id ?? 0)
  })
}

export function criarBanco(caminho = ':memory:') {
  const db = new DatabaseSync(caminho)
  db.exec(`
    CREATE TABLE IF NOT EXISTS usuarios (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      usuario TEXT NOT NULL UNIQUE,
      senha_hash TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS componentes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nome TEXT NOT NULL,
      categoria TEXT NOT NULL,
      quantidade INTEGER NOT NULL DEFAULT 0,
      preco_centavos INTEGER NOT NULL DEFAULT 0,
      localizacao TEXT NOT NULL DEFAULT '',
      estoque_minimo INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS movimentacoes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      componente_id INTEGER NOT NULL REFERENCES componentes(id),
      delta INTEGER NOT NULL,
      quantidade_resultante INTEGER NOT NULL,
      criado_em TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS tarefas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      titulo TEXT NOT NULL,
      descricao TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pendente',
      prioridade TEXT NOT NULL DEFAULT 'Media',
      data_limite TEXT,
      etiquetas TEXT NOT NULL DEFAULT '[]',
      criada_em TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS livros (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      titulo TEXT NOT NULL,
      autor TEXT NOT NULL,
      ano INTEGER,
      genero TEXT NOT NULL DEFAULT '',
      paginas INTEGER NOT NULL DEFAULT 0,
      lido INTEGER NOT NULL DEFAULT 0,
      nota INTEGER NOT NULL DEFAULT 0,
      favorito INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS emprestimos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      livro_id INTEGER NOT NULL REFERENCES livros(id),
      pessoa TEXT NOT NULL,
      data_emprestimo TEXT NOT NULL,
      data_devolucao_prevista TEXT NOT NULL,
      data_devolucao TEXT
    );
    CREATE TABLE IF NOT EXISTS metas_leitura (
      ano INTEGER PRIMARY KEY,
      livros INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS transacoes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      descricao TEXT NOT NULL,
      tipo TEXT NOT NULL,
      valor_centavos INTEGER NOT NULL,
      categoria TEXT NOT NULL DEFAULT 'outros',
      data TEXT NOT NULL,
      criada_em TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS log_auditoria (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      usuario TEXT,
      acao TEXT NOT NULL,
      recurso TEXT NOT NULL,
      recurso_id INTEGER,
      detalhes TEXT NOT NULL DEFAULT '{}',
      criado_em TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_log_auditoria_usuario ON log_auditoria(usuario);
    CREATE INDEX IF NOT EXISTS idx_log_auditoria_recurso ON log_auditoria(recurso);
  `)

  const existe = db.prepare('SELECT COUNT(*) AS total FROM usuarios').get()
  if (existe.total === 0) {
    db.prepare('INSERT INTO usuarios (usuario, senha_hash) VALUES (?, ?)').run(
      'admin',
      hashSenha('admin', 'm1000senha'),
    )
    db.prepare(
      "INSERT INTO livros (titulo, autor, ano, genero, paginas, lido, nota) VALUES ('Dom Casmurro', 'Machado de Assis', 1899, 'romance', 256, 1, 5)",
    ).run()
    db.prepare(
      "INSERT INTO livros (titulo, autor, ano, genero, paginas, lido, nota) VALUES ('1984', 'George Orwell', 1949, 'distopia', 328, 1, 4)",
    ).run()
  }
  return db
}

// ---------------------------------------------------------------- usuários
export function validarCredenciais(corpo) {
  if (!corpo || typeof corpo !== 'object') return 'Corpo inválido.'
  if (typeof corpo.usuario !== 'string' || corpo.usuario.trim().length < 3)
    return 'Informe um usuário com pelo menos 3 caracteres.'
  if (typeof corpo.senha !== 'string' || corpo.senha.length < 6)
    return 'A senha precisa de pelo menos 6 caracteres.'
  return null
}

export function registrarUsuario(db, usuario, senha) {
  const erro = validarCredenciais({ usuario, senha })
  if (erro) throw erroHttp(erro)
  const existente = db.prepare('SELECT id FROM usuarios WHERE usuario = ?').get(usuario.trim())
  if (existente) throw erroHttp('Usuário já existe.', 409)
  const info = db
    .prepare('INSERT INTO usuarios (usuario, senha_hash) VALUES (?, ?)')
    .run(usuario.trim(), hashSenha(usuario.trim(), senha))
  return { id: Number(info.lastInsertRowid), usuario: usuario.trim() }
}

export function buscarUsuario(db, usuario) {
  return db.prepare('SELECT * FROM usuarios WHERE usuario = ?').get(usuario) ?? null
}

// ---------------------------------------------------------------- estoque
export function validarComponente(corpo) {
  if (!corpo || typeof corpo !== 'object') return 'Corpo inválido.'
  const { nome, categoria, quantidade, precoCentavos } = corpo
  if (typeof nome !== 'string' || nome.trim() === '') return 'Informe o nome do componente.'
  if (typeof categoria !== 'string' || categoria.trim() === '') return 'Informe a categoria.'
  if (!Number.isInteger(quantidade) || quantidade < 0) return 'Quantidade deve ser um inteiro ≥ 0.'
  if (!Number.isInteger(precoCentavos) || precoCentavos < 0)
    return 'Preço deve ser um inteiro ≥ 0 (centavos).'
  const estoqueMinimo = corpo.estoqueMinimo ?? 0
  if (!Number.isInteger(estoqueMinimo) || estoqueMinimo < 0)
    return 'Estoque mínimo deve ser um inteiro ≥ 0.'
  return null
}

function paraComponente(linha) {
  if (!linha) return null
  return {
    id: linha.id,
    nome: linha.nome,
    categoria: linha.categoria,
    quantidade: linha.quantidade,
    precoCentavos: linha.preco_centavos,
    localizacao: linha.localizacao,
    estoqueMinimo: linha.estoque_minimo ?? 0,
    baixoEstoque: linha.quantidade <= (linha.estoque_minimo ?? 0),
  }
}

const CAMPOS_COMPONENTE = {
  id: 'id',
  nome: 'nome',
  categoria: 'categoria',
  quantidade: 'quantidade',
  precoCentavos: 'precoCentavos',
  estoqueMinimo: 'estoqueMinimo',
  localizacao: 'localizacao',
  baixoEstoque: 'baixoEstoque',
}

export function listarComponentes(db, { categoria, busca, somenteBaixo, ordenar } = {}) {
  const condicoes = []
  const params = []
  if (categoria) {
    condicoes.push('categoria = ?')
    params.push(categoria)
  }
  if (somenteBaixo) condicoes.push('quantidade <= estoque_minimo')
  if (busca) {
    condicoes.push('lower(nome) LIKE lower(?)')
    params.push(`%${busca}%`)
  }
  const where = condicoes.length ? `WHERE ${condicoes.join(' AND ')}` : ''
  const lista = db.prepare(`SELECT * FROM componentes ${where} ORDER BY nome`).all(...params).map(paraComponente)
  return ordenar ? ordenarItens(lista, ordenar, CAMPOS_COMPONENTE) : lista
}

export function listarComponentesPaginado(
  db,
  { categoria, busca, somenteBaixo, limite, deslocamento, pagina, porPagina, ordenar } = {},
) {
  const todos = listarComponentes(db, { categoria, busca, somenteBaixo, ordenar })
  const pag = normalizarPaginacao({ pagina, porPagina, limite, deslocamento })
  return {
    componentes: todos.slice(pag.deslocamento, pag.deslocamento + pag.porPagina),
    total: todos.length,
    pagina: pag.pagina,
    porPagina: pag.porPagina,
    limite: pag.limite,
    deslocamento: pag.deslocamento,
  }
}

export function buscarComponente(db, id) {
  return paraComponente(db.prepare('SELECT * FROM componentes WHERE id = ?').get(id))
}

export function criarComponente(db, dados) {
  const info = db
    .prepare(
      'INSERT INTO componentes (nome, categoria, quantidade, preco_centavos, localizacao, estoque_minimo) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .run(
      dados.nome.trim(),
      dados.categoria.trim(),
      dados.quantidade,
      dados.precoCentavos,
      dados.localizacao ?? '',
      dados.estoqueMinimo ?? 0,
    )
  return buscarComponente(db, Number(info.lastInsertRowid))
}

export function atualizarComponente(db, id, dados) {
  const atual = buscarComponente(db, id)
  if (!atual) return null
  const novo = { ...atual, ...dados }
  const erro = validarComponente(novo)
  if (erro) throw erroHttp(erro)
  db.prepare(
    'UPDATE componentes SET nome = ?, categoria = ?, quantidade = ?, preco_centavos = ?, localizacao = ?, estoque_minimo = ? WHERE id = ?',
  ).run(novo.nome.trim(), novo.categoria.trim(), novo.quantidade, novo.precoCentavos, novo.localizacao ?? '', novo.estoqueMinimo ?? 0, id)
  return buscarComponente(db, id)
}

export function removerComponente(db, id) {
  return db.prepare('DELETE FROM componentes WHERE id = ?').run(id).changes > 0
}

export function movimentar(db, id, delta) {
  const atual = buscarComponente(db, id)
  if (!atual) return null
  if (!Number.isInteger(delta) || delta === 0)
    throw erroHttp('Informe um delta inteiro diferente de zero.')
  const novaQuantidade = atual.quantidade + delta
  if (novaQuantidade < 0) throw erroHttp('Estoque insuficiente para essa saída.')
  db.prepare('UPDATE componentes SET quantidade = ? WHERE id = ?').run(novaQuantidade, id)
  db.prepare(
    'INSERT INTO movimentacoes (componente_id, delta, quantidade_resultante, criado_em) VALUES (?, ?, ?, ?)',
  ).run(id, delta, novaQuantidade, new Date().toISOString())
  return buscarComponente(db, id)
}

export function listarMovimentacoes(db, id) {
  return db
    .prepare('SELECT * FROM movimentacoes WHERE componente_id = ? ORDER BY id DESC')
    .all(id)
    .map((l) => ({
      id: l.id,
      componenteId: l.componente_id,
      delta: l.delta,
      quantidadeResultante: l.quantidade_resultante,
      criadoEm: l.criado_em,
    }))
}

export function resumoEstoque(db) {
  const linha = db
    .prepare(
      `SELECT COUNT(*) AS itens, COALESCE(SUM(quantidade), 0) AS unidades,
              COALESCE(SUM(quantidade * preco_centavos), 0) AS valor_centavos FROM componentes`,
    )
    .get()
  const baixos = db
    .prepare('SELECT COUNT(*) AS total FROM componentes WHERE quantidade <= estoque_minimo')
    .get()
  return {
    itens: Number(linha.itens),
    unidades: Number(linha.unidades),
    valorCentavos: Number(linha.valor_centavos),
    itensBaixos: Number(baixos.total),
  }
}

export function resumoCategorias(db) {
  return db
    .prepare(
      `SELECT categoria, COUNT(*) AS itens, COALESCE(SUM(quantidade), 0) AS unidades,
              COALESCE(SUM(quantidade * preco_centavos), 0) AS valor_centavos,
              SUM(CASE WHEN quantidade <= estoque_minimo THEN 1 ELSE 0 END) AS itens_baixos
         FROM componentes GROUP BY categoria ORDER BY categoria`,
    )
    .all()
    .map((l) => ({
      categoria: l.categoria,
      itens: Number(l.itens),
      unidades: Number(l.unidades),
      valorCentavos: Number(l.valor_centavos),
      itensBaixos: Number(l.itens_baixos),
    }))
}

function campoCsv(valor) {
  const texto = String(valor ?? '')
  return /[";\n\r]/.test(texto) ? `"${texto.replace(/"/g, '""')}"` : texto
}

export function paraCsvComponentes(db, { categoria, somenteBaixo } = {}) {
  const componentes = listarComponentes(db, { categoria, somenteBaixo })
  const linhas = ['id;nome;categoria;quantidade;precoCentavos;estoqueMinimo;localizacao;baixoEstoque']
  for (const c of componentes) {
    linhas.push(
      [c.id, campoCsv(c.nome), campoCsv(c.categoria), c.quantidade, c.precoCentavos, c.estoqueMinimo, campoCsv(c.localizacao), c.baixoEstoque ? 'sim' : 'nao'].join(';'),
    )
  }
  return `\uFEFF${linhas.join('\n')}`
}

export function importarComponentes(db, itens) {
  if (!Array.isArray(itens) || itens.length === 0)
    throw erroHttp('Envie um array não vazio de componentes.')
  if (itens.length > 500) throw erroHttp('Importação limitada a 500 itens por vez.')
  const erros = []
  const componentes = []
  itens.forEach((item, indice) => {
    const erro = validarComponente(item)
    if (erro) erros.push({ indice, erro })
    else componentes.push(criarComponente(db, item))
  })
  return { importados: componentes.length, erros, componentes }
}

// ---------------------------------------------------------------- tarefas
const STATUS_TAREFA = ['pendente', 'fazendo', 'concluida']
const PRIORIDADES = ['Baixa', 'Media', 'Alta']

export function normalizarPrioridade(prioridade) {
  const chave = String(prioridade ?? '').trim().toLowerCase()
  if (chave === 'alta') return 'Alta'
  if (chave === 'media' || chave === 'média') return 'Media'
  if (chave === 'baixa') return 'Baixa'
  return null
}

export function normalizarEtiquetas(etiquetas) {
  if (!Array.isArray(etiquetas)) return []
  const vistas = new Set()
  const resultado = []
  for (const item of etiquetas) {
    const limpa = String(item ?? '').trim()
    const chave = limpa.toLowerCase()
    if (limpa && !vistas.has(chave)) {
      vistas.add(chave)
      resultado.push(limpa)
    }
  }
  return resultado
}

function dataIsoValida(texto) {
  if (typeof texto !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(texto)) return false
  const [ano, mes, dia] = texto.split('-').map(Number)
  const data = new Date(Date.UTC(ano, mes - 1, dia))
  return data.getUTCFullYear() === ano && data.getUTCMonth() === mes - 1 && data.getUTCDate() === dia
}

function validarCamposTarefa(corpo, { parcial = false } = {}) {
  if (!corpo || typeof corpo !== 'object') return 'Corpo inválido.'
  if ((!parcial || 'titulo' in corpo) && (typeof corpo.titulo !== 'string' || !corpo.titulo.trim()))
    return 'Informe o título da tarefa.'
  if ('status' in corpo && corpo.status !== undefined && !STATUS_TAREFA.includes(corpo.status))
    return `Status inválido. Use ${STATUS_TAREFA.join(', ')}.`
  if ('prioridade' in corpo && corpo.prioridade !== undefined && !normalizarPrioridade(corpo.prioridade))
    return 'Prioridade inválida. Use Baixa, Media ou Alta.'
  if ('dataLimite' in corpo && corpo.dataLimite != null && !dataIsoValida(corpo.dataLimite))
    return 'Data limite inválida. Use o formato yyyy-MM-dd.'
  if ('etiquetas' in corpo && corpo.etiquetas !== undefined) {
    if (!Array.isArray(corpo.etiquetas)) return 'Etiquetas devem ser uma lista de textos.'
    if (corpo.etiquetas.length > 10) return 'No máximo 10 etiquetas por tarefa.'
    if (normalizarEtiquetas(corpo.etiquetas).some((e) => e.length > 30))
      return 'Cada etiqueta pode ter no máximo 30 caracteres.'
  }
  return null
}

function tarefaVencida(linha, hojeIso) {
  return linha.status !== 'concluida' && linha.data_limite !== null && linha.data_limite < hojeIso
}

function paraTarefa(linha, hojeIso = new Date().toISOString().slice(0, 10)) {
  if (!linha) return null
  return {
    id: linha.id,
    titulo: linha.titulo,
    descricao: linha.descricao,
    status: linha.status,
    prioridade: linha.prioridade,
    dataLimite: linha.data_limite,
    etiquetas: JSON.parse(linha.etiquetas || '[]'),
    vencida: tarefaVencida(linha, hojeIso),
    criadaEm: linha.criada_em,
  }
}

export function criarTarefa(db, corpo) {
  const erro = validarCamposTarefa(corpo)
  if (erro) throw erroHttp(erro)
  const info = db
    .prepare(
      'INSERT INTO tarefas (titulo, descricao, status, prioridade, data_limite, etiquetas, criada_em) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .run(
      corpo.titulo.trim(),
      String(corpo.descricao ?? '').trim(),
      corpo.status ?? 'pendente',
      normalizarPrioridade(corpo.prioridade) ?? 'Media',
      corpo.dataLimite ?? null,
      JSON.stringify(normalizarEtiquetas(corpo.etiquetas)),
      new Date().toISOString(),
    )
  return buscarTarefa(db, Number(info.lastInsertRowid))
}

export function listarTarefas(db, { status, prioridade, busca, tag, vencidas, ordenar } = {}) {
  const hojeIso = new Date().toISOString().slice(0, 10)
  let linhas = db.prepare('SELECT * FROM tarefas ORDER BY id').all()
  if (status && STATUS_TAREFA.includes(status)) linhas = linhas.filter((l) => l.status === status)
  const prioridadeOk = prioridade ? normalizarPrioridade(prioridade) : null
  if (prioridadeOk) linhas = linhas.filter((l) => l.prioridade === prioridadeOk)
  if (busca) {
    const termo = busca.toLowerCase()
    linhas = linhas.filter(
      (l) => l.titulo.toLowerCase().includes(termo) || l.descricao.toLowerCase().includes(termo),
    )
  }
  if (tag) {
    const alvo = tag.trim().toLowerCase()
    linhas = linhas.filter((l) =>
      JSON.parse(l.etiquetas || '[]').some((e) => e.toLowerCase() === alvo),
    )
  }
  if (vencidas === true) linhas = linhas.filter((l) => tarefaVencida(l, hojeIso))

  const peso = (p) => PRIORIDADES.indexOf(p)
  const lista = linhas.map((l) => paraTarefa(l, hojeIso))
  if (!ordenar) return lista
  // Legado: "prioridade" = Alta primeiro; "prazo" = dataLimite crescente.
  // Prefixo "-" inverte ambos; demais campos usam ordenarItens (400 se inválido).
  const texto = String(ordenar)
  const invertido = texto.startsWith('-')
  const campo = invertido || texto.startsWith('+') ? texto.slice(1) : texto
  if (campo === 'prioridade') {
    const sinal = invertido ? 1 : -1
    return lista.sort((a, b) => sinal * (peso(a.prioridade) - peso(b.prioridade)) || a.id - b.id)
  }
  if (campo === 'prazo' || campo === 'dataLimite') {
    const sinal = invertido ? -1 : 1
    return lista.sort((a, b) => {
      if (a.dataLimite == null && b.dataLimite == null) return a.id - b.id
      if (a.dataLimite == null) return 1
      if (b.dataLimite == null) return -1
      return sinal * a.dataLimite.localeCompare(b.dataLimite) || a.id - b.id
    })
  }
  return ordenarItens(lista, ordenar, {
    id: 'id',
    titulo: 'titulo',
    descricao: 'descricao',
    status: 'status',
    criadaEm: 'criadaEm',
    vencida: 'vencida',
  })
}

export function buscarTarefa(db, id) {
  return paraTarefa(db.prepare('SELECT * FROM tarefas WHERE id = ?').get(id))
}

export function atualizarTarefa(db, id, corpo) {
  const atual = buscarTarefa(db, id)
  if (!atual) return null
  const erro = validarCamposTarefa(corpo, { parcial: true })
  if (erro) throw erroHttp(erro)
  const novo = {
    titulo: 'titulo' in corpo ? corpo.titulo.trim() : atual.titulo,
    descricao: 'descricao' in corpo ? String(corpo.descricao ?? '').trim() : atual.descricao,
    status: corpo.status ?? atual.status,
    prioridade: corpo.prioridade ? normalizarPrioridade(corpo.prioridade) : atual.prioridade,
    dataLimite: 'dataLimite' in corpo ? corpo.dataLimite : atual.dataLimite,
    etiquetas: corpo.etiquetas !== undefined ? normalizarEtiquetas(corpo.etiquetas) : atual.etiquetas,
  }
  db.prepare(
    'UPDATE tarefas SET titulo = ?, descricao = ?, status = ?, prioridade = ?, data_limite = ?, etiquetas = ? WHERE id = ?',
  ).run(novo.titulo, novo.descricao, novo.status, novo.prioridade, novo.dataLimite, JSON.stringify(novo.etiquetas), id)
  return buscarTarefa(db, id)
}

export function moverTarefa(db, id, status) {
  if (!STATUS_TAREFA.includes(status))
    throw erroHttp(`Status inválido. Use ${STATUS_TAREFA.join(', ')}.`)
  const atual = buscarTarefa(db, id)
  if (!atual) return null
  db.prepare('UPDATE tarefas SET status = ? WHERE id = ?').run(status, id)
  return buscarTarefa(db, id)
}

export function removerTarefa(db, id) {
  return db.prepare('DELETE FROM tarefas WHERE id = ?').run(id).changes > 0
}

export function concluirTodasTarefas(db) {
  const info = db
    .prepare("UPDATE tarefas SET status = 'concluida' WHERE status != 'concluida'")
    .run()
  return info.changes
}

export function apagarTarefasConcluidas(db) {
  const info = db.prepare("DELETE FROM tarefas WHERE status = 'concluida'").run()
  return info.changes
}

export function resumoTarefas(db) {
  const tarefas = listarTarefas(db)
  return {
    total: tarefas.length,
    pendentes: tarefas.filter((t) => t.status === 'pendente').length,
    fazendo: tarefas.filter((t) => t.status === 'fazendo').length,
    concluidas: tarefas.filter((t) => t.status === 'concluida').length,
    vencidas: tarefas.filter((t) => t.vencida).length,
    porPrioridade: {
      Alta: tarefas.filter((t) => t.prioridade === 'Alta').length,
      Media: tarefas.filter((t) => t.prioridade === 'Media').length,
      Baixa: tarefas.filter((t) => t.prioridade === 'Baixa').length,
    },
    etiquetas: tarefas
      .flatMap((t) => t.etiquetas)
      .reduce((mapa, etiqueta) => {
        const chave = etiqueta.toLowerCase()
        mapa.set(chave, { etiqueta, total: (mapa.get(chave)?.total ?? 0) + 1 })
        return mapa
      }, new Map())
      .values()
      ? [...tarefas.flatMap((t) => t.etiquetas).reduce((mapa, etiqueta) => {
          const chave = etiqueta.toLowerCase()
          const existente = mapa.get(chave)
          mapa.set(chave, { etiqueta: existente?.etiqueta ?? etiqueta, total: (existente?.total ?? 0) + 1 })
          return mapa
        }, new Map()).values()].sort((a, b) => a.etiqueta.localeCompare(b.etiqueta, 'pt-BR'))
      : [],
  }
}

// ---------------------------------------------------------------- biblioteca
export function validarLivro(corpo, { parcial = false } = {}) {
  if (!corpo || typeof corpo !== 'object') return 'Corpo inválido.'
  if ((!parcial || 'titulo' in corpo) && (typeof corpo.titulo !== 'string' || !corpo.titulo.trim()))
    return 'Informe o título do livro.'
  if ((!parcial || 'autor' in corpo) && (typeof corpo.autor !== 'string' || !corpo.autor.trim()))
    return 'Informe o autor do livro.'
  if ('paginas' in corpo && corpo.paginas != null && (!Number.isInteger(corpo.paginas) || corpo.paginas < 0))
    return 'Páginas deve ser um inteiro ≥ 0.'
  if ('ano' in corpo && corpo.ano != null && !Number.isInteger(corpo.ano)) return 'Ano deve ser um inteiro.'
  if ('nota' in corpo && corpo.nota != null && (!Number.isInteger(corpo.nota) || corpo.nota < 0 || corpo.nota > 5))
    return 'Nota deve ser um inteiro entre 0 e 5.'
  if ('favorito' in corpo && corpo.favorito != null && typeof corpo.favorito !== 'boolean')
    return 'Favorito deve ser verdadeiro ou falso.'
  return null
}

function paraLivro(linha) {
  if (!linha) return null
  return {
    id: linha.id,
    titulo: linha.titulo,
    autor: linha.autor,
    ano: linha.ano,
    genero: linha.genero,
    paginas: linha.paginas,
    lido: Boolean(linha.lido),
    nota: linha.nota,
    favorito: Boolean(linha.favorito),
  }
}

const COLUNAS_LIVRO = {
  id: 'id',
  titulo: 'titulo',
  autor: 'autor',
  ano: 'ano',
  genero: 'genero',
  paginas: 'paginas',
  nota: 'nota',
  lido: 'lido',
  favorito: 'favorito',
}

export function listarLivros(db, { genero, busca, lido, favorito, ordenar, ordem } = {}) {
  const condicoes = []
  const params = []
  if (genero) {
    condicoes.push('genero = ?')
    params.push(genero)
  }
  if (busca) {
    condicoes.push('(lower(titulo) LIKE lower(?) OR lower(autor) LIKE lower(?))')
    params.push(`%${busca}%`, `%${busca}%`)
  }
  if (lido === 'true' || lido === 'false') {
    condicoes.push('lido = ?')
    params.push(lido === 'true' ? 1 : 0)
  }
  if (favorito === 'true' || favorito === 'false') {
    condicoes.push('favorito = ?')
    params.push(favorito === 'true' ? 1 : 0)
  }
  let coluna = COLUNAS_LIVRO.titulo
  let direcao = ordem === 'desc' ? 'DESC' : 'ASC'
  if (ordenar) {
    const interpretada = interpretarOrdenacao(ordenar, Object.keys(COLUNAS_LIVRO), ordem)
    coluna = COLUNAS_LIVRO[interpretada.campo]
    direcao = interpretada.direcao === 'desc' ? 'DESC' : 'ASC'
  }
  const where = condicoes.length ? `WHERE ${condicoes.join(' AND ')}` : ''
  return db
    .prepare(`SELECT * FROM livros ${where} ORDER BY ${coluna} ${direcao}`)
    .all(...params)
    .map(paraLivro)
}

export function buscarLivro(db, id) {
  return paraLivro(db.prepare('SELECT * FROM livros WHERE id = ?').get(id))
}

export function criarLivro(db, corpo) {
  const erro = validarLivro(corpo)
  if (erro) throw erroHttp(erro)
  const info = db
    .prepare(
      'INSERT INTO livros (titulo, autor, ano, genero, paginas, lido, nota, favorito) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(
      corpo.titulo.trim(),
      corpo.autor.trim(),
      corpo.ano ?? null,
      String(corpo.genero ?? '').trim(),
      corpo.paginas ?? 0,
      corpo.lido ? 1 : 0,
      corpo.nota ?? 0,
      corpo.favorito ? 1 : 0,
    )
  return buscarLivro(db, Number(info.lastInsertRowid))
}

export function atualizarLivro(db, id, corpo) {
  const atual = buscarLivro(db, id)
  if (!atual) return null
  const erro = validarLivro(corpo, { parcial: true })
  if (erro) throw erroHttp(erro)
  const novo = {
    titulo: 'titulo' in corpo ? corpo.titulo.trim() : atual.titulo,
    autor: 'autor' in corpo ? corpo.autor.trim() : atual.autor,
    ano: 'ano' in corpo ? corpo.ano : atual.ano,
    genero: 'genero' in corpo ? String(corpo.genero ?? '').trim() : atual.genero,
    paginas: 'paginas' in corpo ? corpo.paginas ?? 0 : atual.paginas,
    lido: 'lido' in corpo ? (corpo.lido ? 1 : 0) : atual.lido ? 1 : 0,
    nota: 'nota' in corpo ? corpo.nota ?? 0 : atual.nota,
    favorito: 'favorito' in corpo ? (corpo.favorito ? 1 : 0) : atual.favorito ? 1 : 0,
  }
  db.prepare(
    'UPDATE livros SET titulo=?, autor=?, ano=?, genero=?, paginas=?, lido=?, nota=?, favorito=? WHERE id=?',
  ).run(novo.titulo, novo.autor, novo.ano, novo.genero, novo.paginas, novo.lido, novo.nota, novo.favorito, id)
  return buscarLivro(db, id)
}

export function concluirLivro(db, id, notaInformada) {
  const atual = buscarLivro(db, id)
  if (!atual) return null
  const novoLido = !atual.lido
  const nota = notaInformada !== undefined ? notaInformada : novoLido ? atual.nota : 0
  if (!Number.isInteger(nota) || nota < 0 || nota > 5)
    throw erroHttp('Nota deve ser um inteiro entre 0 e 5.')
  db.prepare('UPDATE livros SET lido = ?, nota = ? WHERE id = ?').run(novoLido ? 1 : 0, nota, id)
  return buscarLivro(db, id)
}

export function favoritarLivro(db, id) {
  const atual = buscarLivro(db, id)
  if (!atual) return null
  db.prepare('UPDATE livros SET favorito = ? WHERE id = ?').run(atual.favorito ? 0 : 1, id)
  return buscarLivro(db, id)
}

export function removerLivro(db, id) {
  const ativo = db
    .prepare('SELECT COUNT(*) AS n FROM emprestimos WHERE livro_id = ? AND data_devolucao IS NULL')
    .get(id)
  if (ativo.n > 0)
    throw erroHttp('Livro com empréstimo ativo não pode ser removido. Registre a devolução antes.', 409)
  return db.prepare('DELETE FROM livros WHERE id = ?').run(id).changes > 0
}

export function estatisticasLivros(db) {
  const linha = db
    .prepare(
      `SELECT COUNT(*) AS total, COALESCE(SUM(lido), 0) AS lidos,
              COALESCE(SUM(CASE WHEN lido = 1 THEN paginas ELSE 0 END), 0) AS paginas_lidas,
              COALESCE(AVG(CASE WHEN nota > 0 THEN nota END), 0) AS nota_media,
              COALESCE(SUM(favorito), 0) AS favoritos FROM livros`,
    )
    .get()
  return {
    total: Number(linha.total),
    lidos: Number(linha.lidos),
    naoLidos: Number(linha.total) - Number(linha.lidos),
    paginasLidas: Number(linha.paginas_lidas),
    notaMedia: Math.round(Number(linha.nota_media) * 100) / 100,
    favoritos: Number(linha.favoritos),
  }
}

export function definirMetaLeitura(db, ano, livros) {
  if (!Number.isInteger(ano) || ano < 1900 || ano > 2100)
    throw erroHttp('Informe um ano válido (1900–2100).')
  if (!Number.isInteger(livros) || livros < 1) throw erroHttp('A meta deve ser um inteiro ≥ 1 livro.')
  db.prepare(
    'INSERT INTO metas_leitura (ano, livros) VALUES (?, ?) ON CONFLICT(ano) DO UPDATE SET livros = excluded.livros',
  ).run(ano, livros)
  return { ano, meta: livros }
}

export function statusMetaLeitura(db, ano) {
  const linha = db.prepare('SELECT livros FROM metas_leitura WHERE ano = ?').get(ano)
  const meta = linha ? linha.livros : 0
  const lidos = db.prepare('SELECT COUNT(*) AS n FROM livros WHERE lido = 1').get().n
  return {
    ano,
    meta,
    lidos,
    restantes: Math.max(0, meta - lidos),
    percentual: meta ? Math.round((lidos / meta) * 1000) / 10 : 0,
  }
}

// ---------------------------------------------------------------- empréstimos
function parseData(texto) {
  if (!dataIsoValida(texto)) return null
  const [ano, mes, dia] = texto.split('-').map(Number)
  return new Date(Date.UTC(ano, mes - 1, dia))
}

function paraEmprestimo(linha) {
  if (!linha) return null
  const prevista = parseData(linha.data_devolucao_prevista)
  const devolucao = linha.data_devolucao ? parseData(linha.data_devolucao) : null
  const referencia = devolucao ?? new Date()
  const diasAtraso = prevista
    ? Math.max(0, Math.floor((referencia - prevista) / 86_400_000))
    : 0
  return {
    id: linha.id,
    livroId: linha.livro_id,
    livroTitulo: linha.titulo ?? null,
    livroAutor: linha.autor ?? null,
    pessoa: linha.pessoa,
    dataEmprestimo: linha.data_emprestimo,
    dataDevolucaoPrevista: linha.data_devolucao_prevista,
    dataDevolucao: linha.data_devolucao,
    ativo: devolucao === null,
    atrasado: diasAtraso > 0,
    diasAtraso,
  }
}

const SELECT_EMPRESTIMO =
  'SELECT e.*, l.titulo, l.autor FROM emprestimos e LEFT JOIN livros l ON l.id = e.livro_id'

export function emprestarLivro(db, livroId, { pessoa, dias, dataDevolucaoPrevista } = {}) {
  if (typeof pessoa !== 'string' || !pessoa.trim())
    throw erroHttp('Informe para quem o livro está sendo emprestado.')
  const hoje = new Date()
  let prevista
  if (dataDevolucaoPrevista !== undefined) {
    prevista = parseData(dataDevolucaoPrevista)
    if (!prevista) throw erroHttp('Data de devolução prevista inválida (use yyyy-MM-dd).')
  } else {
    const diasOk = dias === undefined ? 14 : dias
    if (!Number.isInteger(diasOk) || diasOk < 1 || diasOk > 90)
      throw erroHttp('Período de empréstimo deve ser de 1 a 90 dias.')
    prevista = new Date(hoje.getTime() + diasOk * 86_400_000)
  }
  const livro = buscarLivro(db, livroId)
  if (!livro) throw erroHttp('Livro não encontrado.', 404)
  const ativo = db
    .prepare('SELECT COUNT(*) AS n FROM emprestimos WHERE livro_id = ? AND data_devolucao IS NULL')
    .get(livroId)
  if (ativo.n > 0) throw erroHttp('Este livro já está emprestado e ainda não voltou.', 409)
  const info = db
    .prepare(
      'INSERT INTO emprestimos (livro_id, pessoa, data_emprestimo, data_devolucao_prevista) VALUES (?, ?, ?, ?)',
    )
    .run(livroId, pessoa.trim(), hoje.toISOString().slice(0, 10), prevista.toISOString().slice(0, 10))
  return paraEmprestimo(db.prepare(`${SELECT_EMPRESTIMO} WHERE e.id = ?`).get(Number(info.lastInsertRowid)))
}

export function devolverLivro(db, livroId, { dataDevolucao } = {}) {
  let devolucao = new Date()
  if (dataDevolucao !== undefined) {
    devolucao = parseData(dataDevolucao)
    if (!devolucao) throw erroHttp('Data de devolução inválida (use yyyy-MM-dd).')
  }
  const livro = buscarLivro(db, livroId)
  if (!livro) throw erroHttp('Livro não encontrado.', 404)
  const ativo = db
    .prepare(
      'SELECT * FROM emprestimos WHERE livro_id = ? AND data_devolucao IS NULL ORDER BY id DESC LIMIT 1',
    )
    .get(livroId)
  if (!ativo) throw erroHttp('Este livro não tem empréstimo ativo.', 409)
  db.prepare('UPDATE emprestimos SET data_devolucao = ? WHERE id = ?').run(
    devolucao.toISOString().slice(0, 10),
    ativo.id,
  )
  return paraEmprestimo(db.prepare(`${SELECT_EMPRESTIMO} WHERE e.id = ?`).get(ativo.id))
}

export function listarEmprestimos(db, { ativos, atrasados, ordenar } = {}) {
  let lista = db
    .prepare(`${SELECT_EMPRESTIMO} ORDER BY e.data_emprestimo DESC, e.id DESC`)
    .all()
    .map(paraEmprestimo)
  if (ativos === 'true' || ativos === 'false')
    lista = lista.filter((e) => e.ativo === (ativos === 'true'))
  if (atrasados === 'true') lista = lista.filter((e) => e.atrasado)
  if (!ordenar) return lista
  return ordenarItens(lista, ordenar, {
    id: 'id',
    livroId: 'livroId',
    livroTitulo: 'livroTitulo',
    livroAutor: 'livroAutor',
    pessoa: 'pessoa',
    dataEmprestimo: 'dataEmprestimo',
    dataDevolucaoPrevista: 'dataDevolucaoPrevista',
    dataDevolucao: 'dataDevolucao',
    diasAtraso: 'diasAtraso',
  })
}

// ---------------------------------------------------------------- finanças
export function validarTransacao(corpo, { parcial = false } = {}) {
  if (!corpo || typeof corpo !== 'object') return 'Corpo inválido.'
  if ((!parcial || 'descricao' in corpo) && (typeof corpo.descricao !== 'string' || !corpo.descricao.trim()))
    return 'Informe a descrição da transação.'
  if ((!parcial || 'tipo' in corpo) && corpo.tipo !== 'entrada' && corpo.tipo !== 'saida')
    return 'Tipo inválido. Use entrada ou saida.'
  if (
    (!parcial || 'valorCentavos' in corpo) &&
    (!Number.isInteger(corpo.valorCentavos) || corpo.valorCentavos <= 0)
  )
    return 'Valor deve ser um inteiro em centavos maior que zero.'
  if ('data' in corpo && corpo.data != null && !dataIsoValida(corpo.data))
    return 'Data inválida. Use o formato yyyy-MM-dd.'
  if ('categoria' in corpo && corpo.categoria != null && typeof corpo.categoria !== 'string')
    return 'Categoria deve ser um texto.'
  return null
}

function paraTransacao(linha) {
  if (!linha) return null
  return {
    id: linha.id,
    descricao: linha.descricao,
    tipo: linha.tipo,
    valorCentavos: linha.valor_centavos,
    categoria: linha.categoria,
    data: linha.data,
    criadaEm: linha.criada_em,
  }
}

export function criarTransacao(db, corpo) {
  const erro = validarTransacao(corpo)
  if (erro) throw erroHttp(erro)
  const info = db
    .prepare(
      'INSERT INTO transacoes (descricao, tipo, valor_centavos, categoria, data, criada_em) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .run(
      corpo.descricao.trim(),
      corpo.tipo,
      corpo.valorCentavos,
      String(corpo.categoria ?? 'outros').trim() || 'outros',
      corpo.data ?? new Date().toISOString().slice(0, 10),
      new Date().toISOString(),
    )
  return paraTransacao(db.prepare('SELECT * FROM transacoes WHERE id = ?').get(Number(info.lastInsertRowid)))
}

export function listarTransacoes(db, { tipo, categoria, mes, busca, ordenar } = {}) {
  const condicoes = []
  const params = []
  if (tipo === 'entrada' || tipo === 'saida') {
    condicoes.push('tipo = ?')
    params.push(tipo)
  }
  if (categoria) {
    condicoes.push('categoria = ?')
    params.push(categoria)
  }
  if (mes && /^\d{4}-\d{2}$/.test(mes)) {
    condicoes.push('substr(data, 1, 7) = ?')
    params.push(mes)
  }
  if (busca) {
    condicoes.push('lower(descricao) LIKE lower(?)')
    params.push(`%${busca}%`)
  }
  const where = condicoes.length ? `WHERE ${condicoes.join(' AND ')}` : ''
  const lista = db
    .prepare(`SELECT * FROM transacoes ${where} ORDER BY data DESC, id DESC`)
    .all(...params)
    .map(paraTransacao)
  if (!ordenar) return lista
  return ordenarItens(lista, ordenar, {
    id: 'id',
    descricao: 'descricao',
    tipo: 'tipo',
    valorCentavos: 'valorCentavos',
    categoria: 'categoria',
    data: 'data',
    criadaEm: 'criadaEm',
  })
}

export function buscarTransacao(db, id) {
  return paraTransacao(db.prepare('SELECT * FROM transacoes WHERE id = ?').get(id))
}

export function atualizarTransacao(db, id, corpo) {
  const atual = buscarTransacao(db, id)
  if (!atual) return null
  const erro = validarTransacao(corpo, { parcial: true })
  if (erro) throw erroHttp(erro)
  const novo = {
    descricao: 'descricao' in corpo ? corpo.descricao.trim() : atual.descricao,
    tipo: corpo.tipo ?? atual.tipo,
    valorCentavos: corpo.valorCentavos ?? atual.valorCentavos,
    categoria: 'categoria' in corpo ? String(corpo.categoria ?? 'outros').trim() || 'outros' : atual.categoria,
    data: 'data' in corpo ? corpo.data ?? atual.data : atual.data,
  }
  db.prepare(
    'UPDATE transacoes SET descricao = ?, tipo = ?, valor_centavos = ?, categoria = ?, data = ? WHERE id = ?',
  ).run(novo.descricao, novo.tipo, novo.valorCentavos, novo.categoria, novo.data, id)
  return buscarTransacao(db, id)
}

export function removerTransacao(db, id) {
  return db.prepare('DELETE FROM transacoes WHERE id = ?').run(id).changes > 0
}

function mesesRecentes(quantidade = 6) {
  const hoje = new Date()
  const chaves = []
  for (let i = quantidade - 1; i >= 0; i -= 1) {
    const data = new Date(Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth() - i, 1))
    chaves.push(data.toISOString().slice(0, 7))
  }
  return chaves
}

export function resumoFinancas(db, { mes } = {}) {
  const linhas = db.prepare('SELECT * FROM transacoes').all()
  const filtradas = mes ? linhas.filter((l) => l.data.slice(0, 7) === mes) : linhas
  const somar = (lista, tipo) =>
    lista.filter((l) => l.tipo === tipo).reduce((soma, l) => soma + l.valor_centavos, 0)

  const mapaCategorias = new Map()
  for (const transacao of filtradas) {
    const item = mapaCategorias.get(transacao.categoria) ?? { categoria: transacao.categoria, entradasCentavos: 0, saidasCentavos: 0 }
    if (transacao.tipo === 'entrada') item.entradasCentavos += transacao.valor_centavos
    else item.saidasCentavos += transacao.valor_centavos
    mapaCategorias.set(transacao.categoria, item)
  }
  const porCategoria = [...mapaCategorias.values()]
    .map((c) => ({ ...c, saldoCentavos: c.entradasCentavos - c.saidasCentavos }))
    .sort((a, b) => b.saidasCentavos - a.saidasCentavos || a.categoria.localeCompare(b.categoria, 'pt-BR'))

  const porMes = mesesRecentes(6).map((chave) => {
    const doMes = linhas.filter((l) => l.data.slice(0, 7) === chave)
    const entradas = somar(doMes, 'entrada')
    const saidas = somar(doMes, 'saida')
    return { mes: chave, entradasCentavos: entradas, saidasCentavos: saidas, saldoCentavos: entradas - saidas }
  })

  const entradas = somar(filtradas, 'entrada')
  const saidas = somar(filtradas, 'saida')
  return {
    mes: mes ?? null,
    totalTransacoes: filtradas.length,
    entradasCentavos: entradas,
    saidasCentavos: saidas,
    saldoCentavos: entradas - saidas,
    porCategoria,
    porMes,
  }
}

// ---------------------------------------------------------------- painel
export function resumoPainel(db) {
  const estoque = resumoEstoque(db)
  const tarefas = resumoTarefas(db)
  const livros = estatisticasLivros(db)
  const emprestimos = listarEmprestimos(db)
  const financas = resumoFinancas(db)
  return {
    estoque,
    tarefas: {
      total: tarefas.total,
      pendentes: tarefas.pendentes,
      fazendo: tarefas.fazendo,
      concluidas: tarefas.concluidas,
      vencidas: tarefas.vencidas,
    },
    biblioteca: {
      ...livros,
      emprestimosAtivos: emprestimos.filter((e) => e.ativo).length,
      emprestimosAtrasados: emprestimos.filter((e) => e.atrasado).length,
    },
    financas: {
      saldoCentavos: financas.saldoCentavos,
      entradasCentavos: financas.entradasCentavos,
      saidasCentavos: financas.saidasCentavos,
    },
  }
}

// ---------------------------------------------------------------- auditoria
function paraAuditoria(linha) {
  if (!linha) return null
  let detalhes = {}
  try {
    detalhes = JSON.parse(linha.detalhes || '{}')
  } catch {
    detalhes = {}
  }
  return {
    id: linha.id,
    usuario: linha.usuario,
    acao: linha.acao,
    recurso: linha.recurso,
    recursoId: linha.recurso_id,
    detalhes,
    criadoEm: linha.criado_em,
  }
}

export function registrarAuditoria(db, { usuario, acao, recurso, recursoId, detalhes } = {}) {
  const info = db
    .prepare(
      'INSERT INTO log_auditoria (usuario, acao, recurso, recurso_id, detalhes, criado_em) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .run(
      usuario ?? null,
      acao,
      recurso,
      recursoId === undefined || recursoId === null || !Number.isFinite(Number(recursoId)) ? null : Number(recursoId),
      JSON.stringify(detalhes ?? {}),
      new Date().toISOString(),
    )
  return paraAuditoria(db.prepare('SELECT * FROM log_auditoria WHERE id = ?').get(Number(info.lastInsertRowid)))
}

export function listarAuditoria(db, { usuario, recurso, pagina, porPagina } = {}) {
  const condicoes = []
  const params = []
  if (usuario) {
    condicoes.push('usuario = ?')
    params.push(usuario)
  }
  if (recurso) {
    condicoes.push('recurso = ?')
    params.push(String(recurso).replace(/^\//, '').split('/')[0])
  }
  const where = condicoes.length ? `WHERE ${condicoes.join(' AND ')}` : ''
  const total = Number(db.prepare(`SELECT COUNT(*) AS total FROM log_auditoria ${where}`).get(...params).total)
  const pag = normalizarPaginacao({ pagina, porPagina })
  const linhas = db
    .prepare(`SELECT * FROM log_auditoria ${where} ORDER BY id DESC LIMIT ? OFFSET ?`)
    .all(...params, pag.porPagina, pag.deslocamento)
  return { auditoria: linhas.map(paraAuditoria), total, pagina: pag.pagina, porPagina: pag.porPagina }
}

// ---------------------------------------------------------------- relatórios
/** Componentes com quantidade <= limite (padrão 5), menor estoque primeiro. */
export function estoqueBaixo(db, limite = 5) {
  const lim = limite === undefined || limite === null ? 5 : Number(limite)
  if (!Number.isInteger(lim) || lim < 0) throw erroHttp('Limite deve ser um inteiro ≥ 0.')
  return db
    .prepare('SELECT * FROM componentes WHERE quantidade <= ? ORDER BY quantidade ASC, nome ASC, id ASC')
    .all(lim)
    .map(paraComponente)
}


