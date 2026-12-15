import { buildApp } from './app.js'

const porta = Number(process.env.PORT ?? 3000)
const caminhoBanco = process.env.BANCO_CAMINHO ?? 'm1000.db'

const app = buildApp({ caminhoBanco, segredo: process.env.SEGREDO_JWT })
app
  .listen({ port: porta, host: '0.0.0.0' })
  .then(() => console.log(`m1000-api ouvindo na porta ${porta} (banco: ${caminhoBanco})`))
  .catch((erro) => {
    console.error(erro)
    process.exit(1)
  })
