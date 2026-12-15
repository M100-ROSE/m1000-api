import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { buildApp } from '../src/app.js'

let app
let token

const auth = () => ({ Authorization: `Bearer ${token}` })
const ontemIso = () => new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)
const hojeIso = () => new Date().toISOString().slice(0, 10)
const mesAtual = () => hojeIso().slice(0, 7)

before(async () => {
  app = buildApp()
  const login = await app.inject({
    method: 'POST',
    url: '/auth/login',
    payload: { usuario: 'admin', senha: 'm1000senha' },
  })
  assert.equal(login.statusCode, 200)
  token = login.json().token
})

after(async () => {
  await app.close()
})

describe('saúde e autenticação', () => {
  it('/saude lista os domínios sem autenticação e rotas protegidas exigem token', async () => {
    const saude = await app.inject({ method: 'GET', url: '/saude' })
    assert.equal(saude.statusCode, 200)
    assert.deepEqual(saude.json().dominios, [
      'auth', 'estoque', 'tarefas', 'biblioteca', 'emprestimos', 'financas', 'painel',
    ])

    const semToken = await app.inject({ method: 'GET', url: '/painel/resumo' })
    assert.equal(semToken.statusCode, 401)
  })

  it('registra usuário novo, rejeita duplicado e senha curta, e faz login', async () => {
    const criado = await app.inject({
      method: 'POST',
      url: '/auth/registrar',
      payload: { usuario: 'kaike', senha: 'senha123' },
    })
    assert.equal(criado.statusCode, 201)
    assert.equal(criado.json().usuario, 'kaike')

    const duplicado = await app.inject({
      method: 'POST',
      url: '/auth/registrar',
      payload: { usuario: 'kaike', senha: 'outrasenha' },
    })
    assert.equal(duplicado.statusCode, 409)

    const curta = await app.inject({
      method: 'POST',
      url: '/auth/registrar',
      payload: { usuario: 'bia', senha: '123' },
    })
    assert.equal(curta.statusCode, 400)

    const login = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { usuario: 'kaike', senha: 'senha123' },
    })
    assert.equal(login.statusCode, 200)
    assert.ok(login.json().token)

    const errada = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { usuario: 'kaike', senha: 'errada123' },
    })
    assert.equal(errada.statusCode, 401)
  })
})

describe('estoque', () => {
  let componenteId

  it('cria componente com estoque mínimo, movimenta, exporta CSV e resume por categoria', async () => {
    const criado = await app.inject({
      method: 'POST',
      url: '/componentes',
      headers: auth(),
      payload: { nome: 'Resistor 220Ω', categoria: 'resistores', quantidade: 10, precoCentavos: 5, estoqueMinimo: 20 },
    })
    assert.equal(criado.statusCode, 201)
    assert.equal(criado.json().baixoEstoque, true)
    componenteId = criado.json().id

    const movido = await app.inject({
      method: 'POST',
      url: `/componentes/${componenteId}/movimentar`,
      headers: auth(),
      payload: { delta: 100 },
    })
    assert.equal(movido.json().quantidade, 110)
    assert.equal(movido.json().baixoEstoque, false)

    const historico = await app.inject({
      method: 'GET',
      url: `/componentes/${componenteId}/movimentacoes`,
      headers: auth(),
    })
    assert.equal(historico.json().movimentacoes[0].delta, 100)

    const csv = await app.inject({ method: 'GET', url: '/componentes/exportar.csv', headers: auth() })
    assert.equal(csv.statusCode, 200)
    assert.match(csv.headers['content-type'], /text\/csv/)
    assert.ok(csv.payload.includes('Resistor 220'))

    const categorias = await app.inject({ method: 'GET', url: '/categorias', headers: auth() })
    assert.ok(categorias.json().categorias.some((c) => c.categoria === 'resistores' && c.unidades === 110))
  })
})

describe('tarefas', () => {
  it('cria com etiquetas/prazo, filtra por tag e vencidas, move status e faz lote', async () => {
    const criado = await app.inject({
      method: 'POST',
      url: '/tarefas',
      headers: auth(),
      payload: {
        titulo: 'Revisar física',
        prioridade: 'alta',
        dataLimite: ontemIso(),
        etiquetas: ['estudo', 'ESTUDO', ' prova '],
      },
    })
    assert.equal(criado.statusCode, 201)
    assert.equal(criado.json().prioridade, 'Alta')
    assert.deepEqual(criado.json().etiquetas, ['estudo', 'prova'])
    assert.equal(criado.json().vencida, true)
    const id = criado.json().id

    const porTag = await app.inject({ method: 'GET', url: '/tarefas?tag=ESTUDO', headers: auth() })
    assert.ok(porTag.json().tarefas.some((t) => t.id === id))

    const vencidas = await app.inject({ method: 'GET', url: '/tarefas?vencidas=true', headers: auth() })
    assert.ok(vencidas.json().tarefas.some((t) => t.id === id))

    const invalido = await app.inject({
      method: 'POST',
      url: `/tarefas/${id}/mover`,
      headers: auth(),
      payload: { status: 'arquivada' },
    })
    assert.equal(invalido.statusCode, 400)

    const movida = await app.inject({
      method: 'POST',
      url: `/tarefas/${id}/mover`,
      headers: auth(),
      payload: { status: 'fazendo' },
    })
    assert.equal(movida.json().status, 'fazendo')
    assert.equal(movida.json().vencida, true)

    const todas = await app.inject({
      method: 'POST',
      url: '/tarefas/concluir-todas',
      headers: auth(),
    })
    assert.ok(todas.json().concluidas >= 1)

    const resumo = await app.inject({ method: 'GET', url: '/tarefas/resumo', headers: auth() })
    assert.equal(resumo.json().concluidas, resumo.json().total)
    assert.ok(resumo.json().etiquetas.some((e) => e.etiqueta === 'estudo' && e.total === 1))

    const apagadas = await app.inject({ method: 'DELETE', url: '/tarefas/concluidas', headers: auth() })
    assert.ok(apagadas.json().removidas >= 1)
    const lista = await app.inject({ method: 'GET', url: '/tarefas', headers: auth() })
    assert.equal(lista.json().tarefas.length, 0)
  })

  it('rejeita tarefa sem título e prioridade inválida', async () => {
    const semTitulo = await app.inject({ method: 'POST', url: '/tarefas', headers: auth(), payload: {} })
    assert.equal(semTitulo.statusCode, 400)
    const prioridadeRuim = await app.inject({
      method: 'POST',
      url: '/tarefas',
      headers: auth(),
      payload: { titulo: 'X', prioridade: 'urgente' },
    })
    assert.equal(prioridadeRuim.statusCode, 400)
  })
})

describe('biblioteca e empréstimos', () => {
  it('favorita, empresta em atraso, bloqueia remoção e devolve', async () => {
    const lista = await app.inject({ method: 'GET', url: '/livros?busca=Casmurro', headers: auth() })
    const livro = lista.json().livros[0]
    assert.ok(livro)

    const favoritado = await app.inject({
      method: 'POST',
      url: `/livros/${livro.id}/favoritar`,
      headers: auth(),
    })
    assert.equal(favoritado.json().favorito, true)

    const emprestimo = await app.inject({
      method: 'POST',
      url: `/livros/${livro.id}/emprestar`,
      headers: auth(),
      payload: { pessoa: 'Ana', dataDevolucaoPrevista: ontemIso() },
    })
    assert.equal(emprestimo.statusCode, 201)
    assert.equal(emprestimo.json().ativo, true)
    assert.equal(emprestimo.json().atrasado, true)

    const segundo = await app.inject({
      method: 'POST',
      url: `/livros/${livro.id}/emprestar`,
      headers: auth(),
      payload: { pessoa: 'Beto', dias: 7 },
    })
    assert.equal(segundo.statusCode, 409)

    const remover = await app.inject({ method: 'DELETE', url: `/livros/${livro.id}`, headers: auth() })
    assert.equal(remover.statusCode, 409)

    const devolvido = await app.inject({
      method: 'POST',
      url: `/livros/${livro.id}/devolver`,
      headers: auth(),
      payload: {},
    })
    assert.equal(devolvido.statusCode, 200)
    assert.equal(devolvido.json().ativo, false)
    assert.equal(devolvido.json().atrasado, true)

    const ativos = await app.inject({ method: 'GET', url: '/emprestimos?ativos=true', headers: auth() })
    assert.equal(ativos.json().emprestimos.length, 0)
  })

  it('meta anual de leitura via PUT/GET', async () => {
    const ano = new Date().getFullYear()
    const definida = await app.inject({
      method: 'PUT',
      url: '/meta',
      headers: auth(),
      payload: { ano, livros: 10 },
    })
    assert.equal(definida.statusCode, 200)
    const status = await app.inject({ method: 'GET', url: `/meta/${ano}`, headers: auth() })
    assert.equal(status.json().meta, 10)
    assert.ok(status.json().lidos >= 1)
  })
})

describe('finanças', () => {
  it('registra entradas/saídas e resume saldo, categorias e meses', async () => {
    const entrada = await app.inject({
      method: 'POST',
      url: '/transacoes',
      headers: auth(),
      payload: { descricao: 'Mesada', tipo: 'entrada', valorCentavos: 50000, categoria: 'trabalho', data: `${mesAtual()}-05` },
    })
    assert.equal(entrada.statusCode, 201)

    const saida = await app.inject({
      method: 'POST',
      url: '/transacoes',
      headers: auth(),
      payload: { descricao: 'Mercado', tipo: 'saida', valorCentavos: 12345, categoria: 'mercado', data: `${mesAtual()}-10` },
    })
    assert.equal(saida.statusCode, 201)

    const invalida = await app.inject({
      method: 'POST',
      url: '/transacoes',
      headers: auth(),
      payload: { descricao: 'X', tipo: 'saida', valorCentavos: 0 },
    })
    assert.equal(invalida.statusCode, 400)

    const resumo = await app.inject({
      method: 'GET',
      url: `/financas/resumo?mes=${mesAtual()}`,
      headers: auth(),
    })
    const corpo = resumo.json()
    assert.equal(corpo.entradasCentavos, 50000)
    assert.equal(corpo.saidasCentavos, 12345)
    assert.equal(corpo.saldoCentavos, 37655)
    assert.ok(corpo.porCategoria.some((c) => c.categoria === 'mercado' && c.saldoCentavos === -12345))
    assert.equal(corpo.porMes.length, 6)
    assert.ok(corpo.porMes.some((m) => m.mes === mesAtual() && m.saldoCentavos === 37655))

    const doMes = await app.inject({
      method: 'GET',
      url: `/transacoes?mes=${mesAtual()}&tipo=saida`,
      headers: auth(),
    })
    assert.equal(doMes.json().transacoes.length, 1)
  })
})

describe('painel', () => {
  it('agrega os cinco domínios em um resumo só', async () => {
    const painel = await app.inject({ method: 'GET', url: '/painel/resumo', headers: auth() })
    assert.equal(painel.statusCode, 200)
    const corpo = painel.json()
    assert.equal(corpo.estoque.itens, 1)
    assert.equal(typeof corpo.tarefas.total, 'number')
    assert.ok(corpo.biblioteca.total >= 2)
    assert.equal(corpo.financas.saldoCentavos, 37655)
  })
})
