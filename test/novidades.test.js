import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { buildApp } from '../src/app.js'

let app
let tokenAdmin
let tokenComum

const comoAdmin = () => ({ Authorization: `Bearer ${tokenAdmin}` })

async function login(usuario, senha) {
  const resposta = await app.inject({ method: 'POST', url: '/auth/login', payload: { usuario, senha } })
  assert.equal(resposta.statusCode, 200, `login de ${usuario} deveria funcionar`)
  return resposta.json().token
}

before(async () => {
  app = buildApp()
  tokenAdmin = await login('admin', 'm1000senha')
  const registro = await app.inject({
    method: 'POST',
    url: '/auth/registrar',
    payload: { usuario: 'comum', senha: 'senha123' },
  })
  assert.equal(registro.statusCode, 201)
  tokenComum = await login('comum', 'senha123')
})

after(async () => {
  await app.close()
})

describe('paginação e ordenação', () => {
  it('tarefas: pagina/porPagina com total e ordenar asc/desc', async () => {
    for (const titulo of ['Pag Beta', 'Pag Alfa', 'Pag Gama']) {
      const criado = await app.inject({
        method: 'POST',
        url: '/tarefas',
        headers: comoAdmin(),
        payload: { titulo },
      })
      assert.equal(criado.statusCode, 201)
    }

    const pagina1 = await app.inject({
      method: 'GET',
      url: '/tarefas?busca=Pag&pagina=1&porPagina=2',
      headers: comoAdmin(),
    })
    assert.equal(pagina1.statusCode, 200)
    assert.equal(pagina1.json().total, 3)
    assert.equal(pagina1.json().pagina, 1)
    assert.equal(pagina1.json().porPagina, 2)
    assert.equal(pagina1.json().tarefas.length, 2)

    const pagina2 = await app.inject({
      method: 'GET',
      url: '/tarefas?busca=Pag&pagina=2&porPagina=2',
      headers: comoAdmin(),
    })
    assert.equal(pagina2.json().tarefas.length, 1)
    const idsPagina1 = pagina1.json().tarefas.map((t) => t.id)
    assert.ok(!idsPagina1.includes(pagina2.json().tarefas[0].id))

    const teto = await app.inject({
      method: 'GET',
      url: '/tarefas?busca=Pag&porPagina=200',
      headers: comoAdmin(),
    })
    assert.equal(teto.json().porPagina, 100)

    const asc = await app.inject({
      method: 'GET',
      url: '/tarefas?busca=Pag&ordenar=titulo&porPagina=100',
      headers: comoAdmin(),
    })
    assert.deepEqual(
      asc.json().tarefas.map((t) => t.titulo),
      ['Pag Alfa', 'Pag Beta', 'Pag Gama'],
    )

    const desc = await app.inject({
      method: 'GET',
      url: '/tarefas?busca=Pag&ordenar=-titulo&porPagina=100',
      headers: comoAdmin(),
    })
    assert.deepEqual(
      desc.json().tarefas.map((t) => t.titulo),
      ['Pag Gama', 'Pag Beta', 'Pag Alfa'],
    )

    const invalido = await app.inject({
      method: 'GET',
      url: '/tarefas?ordenar=campoQueNaoExiste',
      headers: comoAdmin(),
    })
    assert.equal(invalido.statusCode, 400)
    assert.ok(invalido.json().erro)
  })

  it('componentes: pagina/porPagina/ordenar mantendo limite/deslocamento', async () => {
    const itens = [
      { nome: 'PagComp Zeta', quantidade: 30 },
      { nome: 'PagComp Alfa', quantidade: 10 },
      { nome: 'PagComp Meio', quantidade: 20 },
    ]
    for (const item of itens) {
      const criado = await app.inject({
        method: 'POST',
        url: '/componentes',
        headers: comoAdmin(),
        payload: { ...item, categoria: 'paginacao-nova', precoCentavos: 100 },
      })
      assert.equal(criado.statusCode, 201)
    }

    const pagina1 = await app.inject({
      method: 'GET',
      url: '/componentes?categoria=paginacao-nova&pagina=1&porPagina=2&ordenar=quantidade',
      headers: comoAdmin(),
    })
    assert.equal(pagina1.json().total, 3)
    assert.equal(pagina1.json().pagina, 1)
    assert.equal(pagina1.json().porPagina, 2)
    assert.deepEqual(pagina1.json().componentes.map((c) => c.quantidade), [10, 20])

    const desc = await app.inject({
      method: 'GET',
      url: '/componentes?categoria=paginacao-nova&ordenar=-quantidade&porPagina=100',
      headers: comoAdmin(),
    })
    assert.deepEqual(desc.json().componentes.map((c) => c.quantidade), [30, 20, 10])

    const legado = await app.inject({
      method: 'GET',
      url: '/componentes?categoria=paginacao-nova&limite=2&deslocamento=2',
      headers: comoAdmin(),
    })
    assert.equal(legado.json().componentes.length, 1)
    assert.equal(legado.json().limite, 2)
    assert.equal(legado.json().deslocamento, 2)
    assert.equal(legado.json().total, 3)
  })

  it('livros e transações: metadados de paginação e ordenar=-campo', async () => {
    const livros = await app.inject({
      method: 'GET',
      url: '/livros?ordenar=-ano&porPagina=100',
      headers: comoAdmin(),
    })
    assert.equal(livros.json().total, 2)
    assert.equal(livros.json().livros[0].titulo, '1984')

    for (const valorCentavos of [100, 900, 300]) {
      const criada = await app.inject({
        method: 'POST',
        url: '/transacoes',
        headers: comoAdmin(),
        payload: { descricao: 'PagTx', tipo: 'saida', valorCentavos, categoria: 'pag-nova' },
      })
      assert.equal(criada.statusCode, 201)
    }
    const pagina1 = await app.inject({
      method: 'GET',
      url: '/transacoes?categoria=pag-nova&ordenar=-valorCentavos&pagina=1&porPagina=2',
      headers: comoAdmin(),
    })
    assert.deepEqual(pagina1.json().transacoes.map((t) => t.valorCentavos), [900, 300])
    assert.equal(pagina1.json().total, 3)
    const pagina2 = await app.inject({
      method: 'GET',
      url: '/transacoes?categoria=pag-nova&ordenar=-valorCentavos&pagina=2&porPagina=2',
      headers: comoAdmin(),
    })
    assert.deepEqual(pagina2.json().transacoes.map((t) => t.valorCentavos), [100])
  })
})

describe('auditoria', () => {
  it('registra POST bem-sucedido e não registra falha', async () => {
    const criado = await app.inject({
      method: 'POST',
      url: '/tarefas',
      headers: comoAdmin(),
      payload: { titulo: 'Auditoria alvo' },
    })
    assert.equal(criado.statusCode, 201)

    const falho = await app.inject({
      method: 'POST',
      url: '/tarefas',
      headers: comoAdmin(),
      payload: {},
    })
    assert.equal(falho.statusCode, 400)

    const lista = await app.inject({
      method: 'GET',
      url: '/auditoria?usuario=admin&recurso=tarefas&pagina=1&porPagina=100',
      headers: comoAdmin(),
    })
    assert.equal(lista.statusCode, 200)
    const registro = lista.json().auditoria.find((a) => a.recursoId === criado.json().id)
    assert.ok(registro, 'deveria existir registro de auditoria do POST')
    assert.equal(registro.acao, 'POST')
    assert.equal(registro.usuario, 'admin')
    assert.equal(registro.recurso, 'tarefas')
    assert.equal(typeof registro.detalhes, 'object')
    assert.equal(registro.detalhes.statusCode, 201)
    assert.ok(registro.criadoEm)
    // Nenhuma tentativa inválida (400) virou registro desta tarefa.
    assert.ok(!lista.json().auditoria.some((a) => a.detalhes.statusCode === 400))
  })

  it('exige admin: usuário comum recebe 403 e sem token 401', async () => {
    const comum = await app.inject({
      method: 'GET',
      url: '/auditoria',
      headers: { Authorization: `Bearer ${tokenComum}` },
    })
    assert.equal(comum.statusCode, 403)
    assert.ok(comum.json().erro)

    const semToken = await app.inject({ method: 'GET', url: '/auditoria' })
    assert.equal(semToken.statusCode, 401)
  })

  it('filtra por usuário/recurso e pagina', async () => {
    const lista = await app.inject({
      method: 'GET',
      url: '/auditoria?recurso=componentes&pagina=1&porPagina=2',
      headers: comoAdmin(),
    })
    assert.equal(lista.statusCode, 200)
    assert.ok(lista.json().total >= 3)
    assert.equal(lista.json().pagina, 1)
    assert.equal(lista.json().porPagina, 2)
    assert.ok(lista.json().auditoria.every((a) => a.recurso === 'componentes'))
  })
})

describe('relatórios', () => {
  it('estoque-baixo: limite padrão 5, ordenado por quantidade ascendente', async () => {
    const itens = [
      { nome: 'Relat Comp Quatro', quantidade: 4 },
      { nome: 'Relat Comp Zero', quantidade: 0 },
      { nome: 'Relat Comp Nove', quantidade: 9 },
      { nome: 'Relat Comp Seis', quantidade: 6 },
    ]
    for (const item of itens) {
      const criado = await app.inject({
        method: 'POST',
        url: '/componentes',
        headers: comoAdmin(),
        payload: { ...item, categoria: 'relatorio-novo', precoCentavos: 100 },
      })
      assert.equal(criado.statusCode, 201)
    }

    const padrao = await app.inject({
      method: 'GET',
      url: '/relatorios/estoque-baixo',
      headers: comoAdmin(),
    })
    assert.equal(padrao.statusCode, 200)
    assert.equal(padrao.json().limite, 5)
    const quantidadesPadrao = padrao.json().itens.map((c) => c.quantidade)
    assert.ok(quantidadesPadrao.includes(0))
    assert.ok(quantidadesPadrao.includes(4))
    assert.ok(!quantidadesPadrao.includes(6))
    assert.ok(!quantidadesPadrao.includes(9))
    assert.deepEqual(
      quantidadesPadrao,
      [...quantidadesPadrao].sort((a, b) => a - b),
    )
    assert.equal(padrao.json().total, padrao.json().itens.length)
    assert.deepEqual(padrao.json().componentes, padrao.json().itens)

    const limite9 = await app.inject({
      method: 'GET',
      url: '/relatorios/estoque-baixo?limite=9',
      headers: comoAdmin(),
    })
    const quantidades9 = limite9.json().itens.map((c) => c.quantidade)
    assert.ok(quantidades9.includes(9))
    assert.ok(quantidades9.includes(6))

    const invalido = await app.inject({
      method: 'GET',
      url: '/relatorios/estoque-baixo?limite=-1',
      headers: comoAdmin(),
    })
    assert.equal(invalido.statusCode, 400)
    assert.ok(invalido.json().erro)

    const semToken = await app.inject({ method: 'GET', url: '/relatorios/estoque-baixo' })
    assert.equal(semToken.statusCode, 401)
  })
})
