import Fastify from 'fastify'
import { emitirToken, hashSenha, verificarToken } from './auth.js'
import {
  atualizarComponente,
  atualizarLivro,
  atualizarTarefa,
  atualizarTransacao,
  apagarTarefasConcluidas,
  buscarComponente,
  buscarLivro,
  buscarTarefa,
  buscarTransacao,
  buscarUsuario,
  concluirLivro,
  concluirTodasTarefas,
  criarBanco,
  criarComponente,
  criarLivro,
  criarTarefa,
  criarTransacao,
  definirMetaLeitura,
  devolverLivro,
  emprestarLivro,
  estatisticasLivros,
  favoritarLivro,
  importarComponentes,
  listarComponentesPaginado,
  listarEmprestimos,
  listarLivros,
  listarMovimentacoes,
  listarTarefas,
  listarTransacoes,
  moverTarefa,
  movimentar,
  paraCsvComponentes,
  registrarUsuario,
  removerComponente,
  removerLivro,
  removerTarefa,
  removerTransacao,
  resumoCategorias,
  resumoEstoque,
  resumoFinancas,
  resumoPainel,
  resumoTarefas,
  statusMetaLeitura,
} from './db.js'

const SEGREDO_PADRAO = 'dev-segredo-mude-em-producao'

export function buildApp({ caminhoBanco = ':memory:', segredo = SEGREDO_PADRAO } = {}) {
  const app = Fastify({ logger: false })
  const db = criarBanco(caminhoBanco)
  app.decorate('db', db)

  function tratarErro(reply, erro) {
    return reply.code(erro.status ?? 400).send({ erro: erro.message })
  }

  async function autenticar(request, reply) {
    const cabecalho = request.headers.authorization ?? ''
    const token = cabecalho.startsWith('Bearer ') ? cabecalho.slice(7) : null
    const payload = token ? verificarToken(token, segredo) : null
    if (!payload) {
      reply.code(401).send({ erro: 'Não autorizado. Faça login para obter um token válido.' })
      return
    }
    request.usuario = payload.sub
  }

  const protegido = { preHandler: autenticar }

  app.get('/saude', async () => ({
    status: 'ok',
    servico: 'm1000-api',
    dominios: ['auth', 'estoque', 'tarefas', 'biblioteca', 'emprestimos', 'financas', 'painel'],
  }))

  // ---------------------------------------------------------- auth
  app.post('/auth/registrar', async (request, reply) => {
    try {
      const usuario = registrarUsuario(db, request.body?.usuario, request.body?.senha)
      return reply.code(201).send(usuario)
    } catch (e) {
      return tratarErro(reply, e)
    }
  })

  app.post('/auth/login', async (request, reply) => {
    const { usuario, senha } = request.body ?? {}
    if (typeof usuario !== 'string' || typeof senha !== 'string')
      return reply.code(400).send({ erro: 'Informe usuario e senha.' })
    const linha = buscarUsuario(db, usuario)
    if (!linha || linha.senha_hash !== hashSenha(usuario, senha))
      return reply.code(401).send({ erro: 'Usuário ou senha inválidos.' })
    return { token: emitirToken({ sub: usuario }, segredo), usuario }
  })

  // ---------------------------------------------------------- estoque
  app.get('/componentes', protegido, async (request) =>
    listarComponentesPaginado(db, {
      categoria: request.query.categoria,
      busca: request.query.busca,
      somenteBaixo: request.query.baixo === 'true',
      limite: request.query.limite,
      deslocamento: request.query.deslocamento,
    }),
  )

  app.post('/componentes', protegido, async (request, reply) => {
    try {
      return reply.code(201).send(criarComponente(db, request.body))
    } catch (e) {
      return tratarErro(reply, e)
    }
  })

  app.get('/estoque/resumo', protegido, async () => resumoEstoque(db))
  app.get('/categorias', protegido, async () => ({ categorias: resumoCategorias(db) }))

  app.get('/componentes/exportar.csv', protegido, async (request, reply) => {
    const csv = paraCsvComponentes(db, {
      categoria: request.query.categoria,
      somenteBaixo: request.query.baixo === 'true',
    })
    return reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', 'attachment; filename="componentes.csv"')
      .send(csv)
  })

  app.post('/componentes/importar', protegido, async (request, reply) => {
    const itens = Array.isArray(request.body) ? request.body : request.body?.componentes
    try {
      const resultado = importarComponentes(db, itens)
      if (resultado.importados === 0)
        return reply.code(400).send({ erro: 'Nenhum componente válido na importação.', ...resultado })
      return reply.code(201).send(resultado)
    } catch (e) {
      return tratarErro(reply, e)
    }
  })

  app.get('/componentes/:id/movimentacoes', protegido, async (request, reply) => {
    const componente = buscarComponente(db, Number(request.params.id))
    if (!componente) return reply.code(404).send({ erro: 'Componente não encontrado.' })
    return { movimentacoes: listarMovimentacoes(db, Number(request.params.id)) }
  })

  app.get('/componentes/:id', protegido, async (request, reply) => {
    const componente = buscarComponente(db, Number(request.params.id))
    if (!componente) return reply.code(404).send({ erro: 'Componente não encontrado.' })
    return componente
  })

  app.put('/componentes/:id', protegido, async (request, reply) => {
    try {
      const atualizado = atualizarComponente(db, Number(request.params.id), request.body)
      if (!atualizado) return reply.code(404).send({ erro: 'Componente não encontrado.' })
      return atualizado
    } catch (e) {
      return tratarErro(reply, e)
    }
  })

  app.post('/componentes/:id/movimentar', protegido, async (request, reply) => {
    try {
      const atualizado = movimentar(db, Number(request.params.id), request.body?.delta)
      if (!atualizado) return reply.code(404).send({ erro: 'Componente não encontrado.' })
      return atualizado
    } catch (e) {
      return tratarErro(reply, e)
    }
  })

  app.delete('/componentes/:id', protegido, async (request, reply) => {
    if (!removerComponente(db, Number(request.params.id)))
      return reply.code(404).send({ erro: 'Componente não encontrado.' })
    return reply.code(204).send()
  })

  // ---------------------------------------------------------- tarefas
  app.get('/tarefas/resumo', protegido, async () => resumoTarefas(db))

  app.post('/tarefas/concluir-todas', protegido, async () => ({
    concluidas: concluirTodasTarefas(db),
  }))

  app.delete('/tarefas/concluidas', protegido, async () => ({
    removidas: apagarTarefasConcluidas(db),
  }))

  app.get('/tarefas', protegido, async (request) => ({
    tarefas: listarTarefas(db, {
      status: request.query.status,
      prioridade: request.query.prioridade,
      busca: request.query.busca,
      tag: request.query.tag,
      vencidas: request.query.vencidas === 'true',
      ordenar: request.query.ordenar,
    }),
  }))

  app.post('/tarefas', protegido, async (request, reply) => {
    try {
      return reply.code(201).send(criarTarefa(db, request.body))
    } catch (e) {
      return tratarErro(reply, e)
    }
  })

  app.get('/tarefas/:id', protegido, async (request, reply) => {
    const tarefa = buscarTarefa(db, Number(request.params.id))
    if (!tarefa) return reply.code(404).send({ erro: 'Tarefa não encontrada.' })
    return tarefa
  })

  app.put('/tarefas/:id', protegido, async (request, reply) => {
    try {
      const atualizada = atualizarTarefa(db, Number(request.params.id), request.body ?? {})
      if (!atualizada) return reply.code(404).send({ erro: 'Tarefa não encontrada.' })
      return atualizada
    } catch (e) {
      return tratarErro(reply, e)
    }
  })

  app.post('/tarefas/:id/mover', protegido, async (request, reply) => {
    try {
      const movida = moverTarefa(db, Number(request.params.id), request.body?.status)
      if (!movida) return reply.code(404).send({ erro: 'Tarefa não encontrada.' })
      return movida
    } catch (e) {
      return tratarErro(reply, e)
    }
  })

  app.delete('/tarefas/:id', protegido, async (request, reply) => {
    if (!removerTarefa(db, Number(request.params.id)))
      return reply.code(404).send({ erro: 'Tarefa não encontrada.' })
    return reply.code(204).send()
  })

  // ---------------------------------------------------------- biblioteca
  app.get('/livros', protegido, async (request) => ({
    livros: listarLivros(db, {
      genero: request.query.genero,
      busca: request.query.busca,
      lido: request.query.lido,
      favorito: request.query.favorito,
      ordenar: request.query.ordenar,
      ordem: request.query.ordem,
    }),
  }))

  app.post('/livros', protegido, async (request, reply) => {
    try {
      return reply.code(201).send(criarLivro(db, request.body))
    } catch (e) {
      return tratarErro(reply, e)
    }
  })

  app.get('/estatisticas', protegido, async () => estatisticasLivros(db))

  app.get('/livros/:id', protegido, async (request, reply) => {
    const livro = buscarLivro(db, Number(request.params.id))
    if (!livro) return reply.code(404).send({ erro: 'Livro não encontrado.' })
    return livro
  })

  app.put('/livros/:id', protegido, async (request, reply) => {
    try {
      const atualizado = atualizarLivro(db, Number(request.params.id), request.body ?? {})
      if (!atualizado) return reply.code(404).send({ erro: 'Livro não encontrado.' })
      return atualizado
    } catch (e) {
      return tratarErro(reply, e)
    }
  })

  app.post('/livros/:id/concluir', protegido, async (request, reply) => {
    try {
      const atualizado = concluirLivro(db, Number(request.params.id), request.body?.nota)
      if (!atualizado) return reply.code(404).send({ erro: 'Livro não encontrado.' })
      return atualizado
    } catch (e) {
      return tratarErro(reply, e)
    }
  })

  app.post('/livros/:id/favoritar', protegido, async (request, reply) => {
    const atualizado = favoritarLivro(db, Number(request.params.id))
    if (!atualizado) return reply.code(404).send({ erro: 'Livro não encontrado.' })
    return atualizado
  })

  app.delete('/livros/:id', protegido, async (request, reply) => {
    try {
      if (!removerLivro(db, Number(request.params.id)))
        return reply.code(404).send({ erro: 'Livro não encontrado.' })
      return reply.code(204).send()
    } catch (e) {
      return tratarErro(reply, e)
    }
  })

  app.put('/meta', protegido, async (request, reply) => {
    try {
      return definirMetaLeitura(db, request.body?.ano, request.body?.livros)
    } catch (e) {
      return tratarErro(reply, e)
    }
  })

  app.get('/meta/:ano', protegido, async (request) =>
    statusMetaLeitura(db, Number(request.params.ano)),
  )

  // ---------------------------------------------------------- empréstimos
  app.post('/livros/:id/emprestar', protegido, async (request, reply) => {
    try {
      const emprestimo = emprestarLivro(db, Number(request.params.id), request.body ?? {})
      return reply.code(201).send(emprestimo)
    } catch (e) {
      return tratarErro(reply, e)
    }
  })

  app.post('/livros/:id/devolver', protegido, async (request, reply) => {
    try {
      return devolverLivro(db, Number(request.params.id), request.body ?? {})
    } catch (e) {
      return tratarErro(reply, e)
    }
  })

  app.get('/emprestimos', protegido, async (request) => ({
    emprestimos: listarEmprestimos(db, {
      ativos: request.query.ativos,
      atrasados: request.query.atrasados,
    }),
  }))

  // ---------------------------------------------------------- finanças
  app.get('/financas/resumo', protegido, async (request) =>
    resumoFinancas(db, { mes: request.query.mes }),
  )

  app.get('/transacoes', protegido, async (request) => ({
    transacoes: listarTransacoes(db, {
      tipo: request.query.tipo,
      categoria: request.query.categoria,
      mes: request.query.mes,
      busca: request.query.busca,
    }),
  }))

  app.post('/transacoes', protegido, async (request, reply) => {
    try {
      return reply.code(201).send(criarTransacao(db, request.body))
    } catch (e) {
      return tratarErro(reply, e)
    }
  })

  app.get('/transacoes/:id', protegido, async (request, reply) => {
    const transacao = buscarTransacao(db, Number(request.params.id))
    if (!transacao) return reply.code(404).send({ erro: 'Transação não encontrada.' })
    return transacao
  })

  app.put('/transacoes/:id', protegido, async (request, reply) => {
    try {
      const atualizada = atualizarTransacao(db, Number(request.params.id), request.body ?? {})
      if (!atualizada) return reply.code(404).send({ erro: 'Transação não encontrada.' })
      return atualizada
    } catch (e) {
      return tratarErro(reply, e)
    }
  })

  app.delete('/transacoes/:id', protegido, async (request, reply) => {
    if (!removerTransacao(db, Number(request.params.id)))
      return reply.code(404).send({ erro: 'Transação não encontrada.' })
    return reply.code(204).send()
  })

  // ---------------------------------------------------------- painel
  app.get('/painel/resumo', protegido, async () => resumoPainel(db))

  return app
}
