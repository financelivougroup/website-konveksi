// SUPABASE_MCP_URL=http://127.0.0.1:54421/mcp EXPECTED_DB_NAME=konveksi_local node scripts/check-production-preflight.mjs
import { readFile } from 'node:fs/promises'

class GateError extends Error {}

function requireGate(condition, reason) {
  if (!condition) throw new GateError(reason)
}

function parseRows(message) {
  const result = message?.result
  requireGate(message?.jsonrpc === '2.0' && message.id === 1 && !('error' in message) &&
    result && (!('isError' in result) || result.isError === false) &&
    Array.isArray(result.content) && result.content.length === 1 && result.content[0]?.type === 'text',
  'MCP execute_sql failed or returned an invalid response')

  // Supabase places untrusted rows inside a matched pair of per-response tags.
  const payload = JSON.parse(result.content[0].text)
  const tags = payload.result.match(/^<\/?untrusted-data-[a-f0-9-]+>\r?$/gm)
  const data = /^<(untrusted-data-[a-f0-9-]+)>\r?\n([\s\S]*?)\r?\n<\/\1>\r?$/m.exec(payload.result)
  requireGate(tags?.length === 2 && data, 'Invalid SQL result boundaries')
  return JSON.parse(data[2])
}

async function readMessage(response) {
  const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  if (type === 'application/json') return response.json()
  requireGate(type === 'text/event-stream', 'Unexpected MCP response type')
  const events = (await response.text()).split(/\r?\n\r?\n/)
    .map(event => event.split(/\r?\n/).filter(line => line.startsWith('data:')))
    .filter(lines => lines.length)
  requireGate(events.length === 1, 'Expected one MCP response')
  return JSON.parse(events[0].map(line => line.slice(5)).join('\n'))
}

async function main() {
  const { SUPABASE_MCP_URL: url, EXPECTED_DB_NAME: expected } = process.env
  requireGate(/^http:\/\/(127\.0\.0\.1|\[::1\]):[1-9]\d{0,4}\/mcp$/.test(url),
    'Set SUPABASE_MCP_URL to an explicit loopback HTTP address with port and /mcp')
  requireGate(expected?.trim() && expected === expected.trim(), 'Set EXPECTED_DB_NAME explicitly')

  // Bind identity, transaction mode and results to the same snapshot. An absent
  // response must never be mistaken for a successful zero-row preflight.
  const sql = (await readFile(new URL('./production-preflight.sql', import.meta.url), 'utf8')).trim().replace(/;$/, '')
  requireGate(!sql.includes(';'), 'Expected one preflight statement')
  const query = `BEGIN READ ONLY;
SELECT current_database() AS database_name, current_setting('transaction_read_only') AS read_only,
       COALESCE(json_agg(checks), '[]'::json) AS problems
FROM (
${sql}
) AS checks;
ROLLBACK;`
  const response = await fetch(url, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'execute_sql', arguments: { query } } }),
  })
  requireGate(response.ok, 'MCP HTTP request failed')
  const rows = parseRows(await readMessage(response))
  requireGate(Array.isArray(rows) && rows.length === 1 && rows[0]?.read_only === 'on', 'Missing read-only result')
  const [{ database_name, problems }] = rows
  requireGate(database_name === expected, 'Database does not match EXPECTED_DB_NAME')
  requireGate(Array.isArray(problems), 'Missing preflight results')
  requireGate(!problems.length, `${problems.length} contract problem(s)`)
  console.log('Production preflight PASS: expected database, 0 contract problems')
}

main().catch(error => {
  // Never echo the endpoint, database name, remote diagnostics or raw response.
  console.error('Production preflight FAIL:', error instanceof GateError ? error.message : 'Request or response invalid')
  process.exitCode = 1
})
