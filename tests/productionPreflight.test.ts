import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('../scripts/check-production-preflight.mjs', import.meta.url))
const sql = readFileSync(new URL('../scripts/production-preflight.sql', import.meta.url), 'utf8')
const ok = { database_name: 'fixture', read_only: 'on', problems: [] }

function run(url: string, db = 'fixture') {
  const env = { SUPABASE_MCP_URL: url, EXPECTED_DB_NAME: db }
  return new Promise<{ code: number | string; output: string }>(resolve => {
    execFile(process.execPath, [script], { env, timeout: 5000 }, (error, stdout, stderr) => {
      resolve({ code: error ? error.code ?? -1 : 0, output: stdout + stderr })
    })
  })
}

function reply(rows: unknown) {
  const result = `Below:\n<untrusted-data-1234>\n${JSON.stringify(rows)}\n</untrusted-data-1234>\nEnd.`
  return { jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify({ result }) }] } }
}

async function probe(message: unknown, sse = false, status = 200) {
  const requests: string[] = []
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const part of req) body += part
    requests.push(body)
    res.writeHead(status, { 'Content-Type': sse ? 'text/event-stream' : 'application/json' })
    const data = JSON.stringify(message)
    res.end(sse ? `: keepalive\r\n\r\nevent: message\r\ndata: ${data}\r\n\r\n` : data)
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    const result = await run(`http://127.0.0.1:${address.port}/mcp`)
    assert.equal(requests.length, 1)
    const request = JSON.parse(requests[0])
    assert.equal(request.method, 'tools/call')
    assert.equal(request.params.name, 'execute_sql')
    const query = request.params.arguments.query
    assert.match(query, /^BEGIN READ ONLY;/i)
    assert.ok(query.includes(sql.trim().replace(/;$/, '')))
    assert.match(query, /ROLLBACK;$/i)
    return result
  } finally {
    server.close()
  }
}

test('accepts an empty problem list from the expected read-only database over JSON', async () => {
  const result = await probe(reply([ok]))
  assert.equal(result.code, 0, result.output)
  assert.match(result.output, /PASS/)
})

test('accepts Supabase SSE with keepalive and CRLF', async () => {
  const result = await probe(reply([ok]), true)
  assert.equal(result.code, 0, result.output)
})

test('blocks contract gaps without logging untrusted values', async () => {
  const result = await probe(reply([{ ...ok, problems: [{ object: 'secret', issue: 'missing RPC' }] }]))
  assert.equal(result.code, 1)
  assert.match(result.output, /1 contract problem/)
  assert.doesNotMatch(result.output, /secret/)
})

test('rejects missing, ambiguous, writable and wrong-database results', async () => {
  for (const rows of [[], [ok, ok], [{ ...ok, database_name: 'secret' }], [{ ...ok, read_only: 'off' }],
    [{ ...ok, problems: null }], [{ ...ok, problems: '[]' }]]) {
    const result = await probe(reply(rows))
    assert.equal(result.code, 1)
    assert.doesNotMatch(result.output, /secret|PASS/)
  }
})

test('fails closed on transport, RPC, tool and parsing errors', async () => {
  const valid = reply([ok])
  for (const message of [{ ...valid, error: { message: 'secret' } }, { ...valid, id: 2 },
    { ...valid, result: { ...valid.result, isError: true } },
    { ...valid, result: { content: [{ type: 'text', text: 'secret' }] } },
    JSON.parse(JSON.stringify(valid).replace('/untrusted-data-1234', '/untrusted-data-9876'))]) {
    const result = await probe(message, true)
    assert.equal(result.code, 1)
    assert.doesNotMatch(result.output, /secret|PASS/)
  }
  assert.equal((await probe(valid, false, 500)).code, 1)
})

test('requires explicit loopback configuration, without echoing URL or credentials', async () => {
  for (const url of ['', 'https://secret.invalid/mcp', 'http://secret@127.0.0.1:1/mcp',
    'http://127.0.0.1:1/mcp?token=secret', 'http://127.0.0.1.secret:1/mcp']) {
    const result = await run(url)
    assert.equal(result.code, 1)
    assert.match(result.output, /SUPABASE_MCP_URL/)
    assert.doesNotMatch(result.output, /secret/)
  }
  assert.match((await run('http://127.0.0.1:1/mcp', '')).output, /EXPECTED_DB_NAME/)
})
