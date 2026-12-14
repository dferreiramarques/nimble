'use strict';
/* extrair-pitch: a edge function (nucleo.mjs, com fetch e Claude falsos) e a parte da Casca (CascaModelo). */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { pathToFileURL } = require('url');
const M = require('./js/casca-modelo.js');

const NUCLEO = pathToFileURL(path.join(__dirname, '../supabase/functions/extrair-pitch/nucleo.mjs')).href;
const PROJ = '5e3e47e0-0000-4000-8000-000000000001';
const UID = '11111111-2222-4333-8444-555555555555';

function json(status, corpo) { return new Response(JSON.stringify(corpo), { status, headers: { 'Content-Type': 'application/json' } }); }

/* um Supabase mínimo: utilizador, membros e a chave; regista os pedidos */
function cenario(o) {
  o = Object.assign({ email: 'ana@monco.io', acesso: 'editor', apps: ['casca'], chaveConta: null, chaveMonco: 'sk-ant-monco-xxxxxxxxxxxxxxxx', resposta: null, erro: null }, o);
  const chamadas = { fetch: [], claude: [] };
  const deps = {
    env: { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'svc', ANTHROPIC_API_KEY: o.chaveMonco },
    fetch: async (url, init) => {
      chamadas.fetch.push({ url, init });
      if (url.endsWith('/auth/v1/user')) return o.email ? json(200, { id: UID, email: o.email }) : json(401, {});
      if (url.includes('/rest/v1/membros')) return json(200, o.acesso ? [{ acesso: o.acesso, apps: o.apps }] : []);
      if (url.endsWith('/rpc/chave_ia_de')) return json(200, o.chaveConta);
      return json(404, {});
    },
    claude: (chave) => ({ beta: { messages: { create: async (params) => {
      chamadas.claude.push({ chave, params });
      if (o.erro) throw o.erro;
      return o.resposta || { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ tipo: 'saas-web', northStar: 'Receitas partilhadas.', taxonomia: ['receitas', 'Receitas', 'social'], temas: ['feed'], spikes: [], outcomes: ['10 receitas/semana'], papeis: [{ papel: 'PO', responsabilidades: 'prioriza' }] }) }] };
    } } } })
  };
  return { deps, chamadas };
}
function pedido(corpo, extra) {
  return new Request('https://x/functions/v1/extrair-pitch', {
    method: 'POST',
    headers: Object.assign({ authorization: 'Bearer tok', 'content-type': 'application/json', origin: 'https://nimble.monco.io' }, extra || {}),
    body: JSON.stringify(corpo)
  });
}
const ENTRADA = { nome: 'Receitas', tagline: 'o twitter das receitas culinárias', pitch: { proposta: 'Partilhar receitas curtas.' } };

test('nucleo: proposta limpa, chave do monco por omissão, CORS só para a Casca', async () => {
  const n = await import(NUCLEO);
  const { deps, chamadas } = cenario();
  const r = await n.tratar(pedido({ projecto: PROJ, entrada: ENTRADA }), deps);
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.headers.get('access-control-allow-origin'), 'https://nimble.monco.io');
  const b = await r.json();
  assert.strictEqual(b.chave, 'monco');
  assert.deepStrictEqual(b.proposta.taxonomia, ['receitas', 'social']);   // repetidos fora
  assert.strictEqual(b.proposta.tipo, 'saas-web');
  const c = chamadas.claude[0];
  assert.strictEqual(c.chave, 'sk-ant-monco-xxxxxxxxxxxxxxxx');
  assert.strictEqual(c.params.model, 'claude-opus-5-5');
  assert.strictEqual(c.params.output_config.format.type, 'json_schema');
  assert.match(c.params.messages[0].content, /<pitch>[\s\S]*twitter das receitas[\s\S]*<\/pitch>/);
  const r2 = await n.tratar(pedido({ projecto: PROJ, entrada: ENTRADA }, { origin: 'https://mau.example' }), cenario().deps);
  assert.strictEqual(r2.headers.get('access-control-allow-origin'), null);
});

test('nucleo: a chave da conta ganha à do monco; sem nenhuma → 412', async () => {
  const n = await import(NUCLEO);
  let s = cenario({ chaveConta: 'sk-ant-da-ana-xxxxxxxxxxxxxxxx' });
  let r = await n.tratar(pedido({ projecto: PROJ, entrada: ENTRADA }), s.deps);
  assert.strictEqual((await r.json()).chave, 'tua');
  assert.strictEqual(s.chamadas.claude[0].chave, 'sk-ant-da-ana-xxxxxxxxxxxxxxxx');
  s = cenario({ chaveMonco: '' });
  r = await n.tratar(pedido({ projecto: PROJ, entrada: ENTRADA }), s.deps);
  assert.strictEqual(r.status, 412);
  assert.strictEqual(s.chamadas.claude.length, 0);
});

test('nucleo: recusa quem não pode — sem sessão, fora de @monco.io, leitor, sem casca, sem pitch', async () => {
  const n = await import(NUCLEO);
  const casos = [
    [pedido({ projecto: PROJ, entrada: ENTRADA }, { authorization: '' }), {}, 401],
    [pedido({ projecto: PROJ, entrada: ENTRADA }), { email: null }, 401],
    [pedido({ projecto: PROJ, entrada: ENTRADA }), { email: 'ana@gmail.com' }, 403],
    [pedido({ projecto: PROJ, entrada: ENTRADA }), { acesso: 'leitor' }, 403],
    [pedido({ projecto: PROJ, entrada: ENTRADA }), { acesso: null }, 403],
    [pedido({ projecto: PROJ, entrada: ENTRADA }), { apps: ['roadmaps'] }, 403],
    [pedido({ projecto: 'x', entrada: ENTRADA }), {}, 400],
    [pedido({ projecto: PROJ, entrada: { nome: 'só nome', pitch: {} } }), {}, 400]
  ];
  for (const [req, o, status] of casos) {
    const s = cenario(o);
    const r = await n.tratar(req, s.deps);
    assert.strictEqual(r.status, status, JSON.stringify(o));
    assert.strictEqual(s.chamadas.claude.length, 0);
  }
});

test('nucleo: recusa, resposta ilegível e chave recusada dão mensagens claras', async () => {
  const n = await import(NUCLEO);
  let r = await n.tratar(pedido({ projecto: PROJ, entrada: ENTRADA }), cenario({ resposta: { stop_reason: 'refusal', content: [] } }).deps);
  assert.strictEqual(r.status, 422);
  r = await n.tratar(pedido({ projecto: PROJ, entrada: ENTRADA }), cenario({ resposta: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'não é json' }] } }).deps);
  assert.strictEqual(r.status, 502);
  r = await n.tratar(pedido({ projecto: PROJ, entrada: ENTRADA }), cenario({ chaveConta: 'sk-ant-da-ana-xxxxxxxxxxxxxxxx', erro: Object.assign(new Error('x'), { status: 401 }) }).deps);
  assert.strictEqual(r.status, 502);
  assert.match((await r.json()).message, /tua chave/);
});

test('nucleo: limparProposta não confia em nada', async () => {
  const n = await import(NUCLEO);
  const p = n.limparProposta({ tipo: 'foguetão', northStar: 'x'.repeat(900), taxonomia: ['a\u0000b', '', 'A b', 7], papeis: [{ papel: 'PO' }, { papel: 'po' }, null], extra: 1 });
  assert.strictEqual(p.tipo, null);
  assert.strictEqual(p.northStar.length, 600);
  assert.deepStrictEqual(p.taxonomia, ['a b', '7']);
  assert.deepStrictEqual(p.papeis, [{ papel: 'PO', responsabilidades: '' }]);
  assert.strictEqual(p.extra, undefined);
  assert.deepStrictEqual(p.spikes, []);
});

test('modelo: entradaPitch e temPitch', () => {
  assert.strictEqual(M.temPitch({ nome: 'X' }), false);
  assert.strictEqual(M.temPitch({ pitch: { alcance: 'PT' } }), true);
  const e = M.entradaPitch({ nome: ' X ', tagline: 'T', pitch: { proposta: 'P' }, taxonomia: ['a'] });
  assert.deepStrictEqual(Object.keys(e), ['nome', 'tagline', 'pitch']);
  assert.strictEqual(e.nome, 'X');
});

test('modelo: aceitar junta listas, substitui texto, papéis viram pessoas; o humano fica', () => {
  const casca = M.limparCasca({ canvas: { taxonomia: ['receitas'], northStar: 'antiga' }, equipa: [] });
  const prop = M.limparProposta({ tipo: 'pwa-mit', northStar: 'nova', taxonomia: ['Receitas', 'social'], temas: ['feed'], papeis: [{ papel: 'PO', responsabilidades: 'prioriza' }] });
  assert.deepStrictEqual(M.novosItens(casca.canvas.taxonomia, prop.taxonomia), ['social']);
  assert.deepStrictEqual(M.camposPropostos(prop), ['tipo', 'northStar', 'taxonomia', 'temas', 'papeis']);
  assert.strictEqual(M.aceitarCampo(casca, prop, 'taxonomia', 1000), true);
  assert.deepStrictEqual(casca.canvas.taxonomia, ['receitas', 'social']);
  assert.strictEqual(casca.canvas.extraidoPorIA, 1000);
  assert.strictEqual(prop.taxonomia, undefined);
  M.aceitarCampo(casca, prop, 'northStar', 2000);
  assert.strictEqual(casca.canvas.northStar, 'nova');
  M.aceitarCampo(casca, prop, 'papeis', 3000);
  assert.strictEqual(casca.equipa.length, 1);
  assert.strictEqual(casca.equipa[0].papeis[0].papel, 'PO');
  assert.match(casca.equipa[0].id, /^mem_/);
  const limpo = M.limparCasca(casca);
  assert.strictEqual(limpo.canvas.extraidoPorIA, 3000);
  assert.strictEqual(limpo.equipa[0].nome, 'PO (por atribuir)');
  // aceitar uma lista sem nada novo não muda nem marca
  const prop2 = M.limparProposta({ taxonomia: ['social'] });
  assert.strictEqual(M.aceitarCampo(casca, prop2, 'taxonomia', 9999), false);
  assert.strictEqual(casca.canvas.extraidoPorIA, 3000);
});
