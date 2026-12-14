#!/usr/bin/env node
'use strict';
/* supabase-falso.js — um Supabase de mentira, em memória, só para testar a Casca no browser sem contas reais.
 *   node dev/supabase-falso.js [porta] [--semente]   (omissão 54399; só ouve em 127.0.0.1)
 *   servir a Casca (e o Veredicto) com SUPABASE_URL=http://127.0.0.1:54399 SUPABASE_KEY=falsa
 * O «email» do link mágico não é enviado: GET /falso/entrar?email=… faz o redirect com os tokens para o
 * `redirect_to` que essa conta pediu (a Casca ou o Veredicto); `&redirect=…` força outro destino local.
 * --semente: um projecto «Projecto semente» (dono@monco.io dono, editor@monco.io editor, leitor@monco.io leitor)
 * com uma board `tipo: "incremento"` na fatia taskboards — para ligar hipóteses sem o Taskboards ter modo monco.
 * Imita as regras do esquema real (só @monco.io, membros, dono, leitor, gravar com versão), não o PostgREST inteiro. */
const http = require('http');
const crypto = require('crypto');

const ARGS = process.argv.slice(2);
const PORTA = Number(ARGS.find((a) => /^\d+$/.test(a))) || 54399;
const SEMENTE = ARGS.includes('--semente');
const APPS = ['casca', 'roadmaps', 'taskboards', 'diagramico', 'veredicto'];
const path = require('path');
const { pathToFileURL } = require('url');
const SEM_CHAVE_MONCO = ARGS.includes('--sem-chave-monco');   // simula o monco sem ANTHROPIC_API_KEY
const SERVICE = 'falsa-service';
const db = { users: {}, projectos: [], membros: [], fatias: [], perfis: {}, chaves: {} };

/* um Claude de mentira para a extracção: resposta fixa tirada das palavras do pitch; «RECUSA» no pitch → recusa */
function claudeFalso() {
  return { beta: { messages: { create: async (params) => {
    await new Promise((ok) => setTimeout(ok, 700));
    const texto = String(params.messages[0].content);
    if (/RECUSA/.test(texto)) return { stop_reason: 'refusal', content: [] };
    const palavras = [...new Set((texto.toLowerCase().match(/\p{L}{6,}/gu) || []).filter((w) => !['proposta', 'utilizadores', 'tagline', 'diferenciador', 'cronologia', 'alcance', 'projecto', 'esquema', 'arranque', 'segundo'].includes(w)))];
    const json = {
      tipo: 'pwa-mit',
      northStar: 'Pôr ' + (palavras[0] || 'o produto') + ' nas mãos de quem precisa, sem atrito.',
      taxonomia: palavras.slice(0, 5).concat(['onboarding']),
      temas: ['Primeira experiência', 'Partilha', 'Desempenho offline'],
      spikes: ['Sincronização offline', 'Pesquisa em texto livre'],
      outcomes: ['Primeiro uso completo em menos de 2 min', '30% voltam na semana seguinte'],
      papeis: [{ papel: 'PO', responsabilidades: 'Prioriza o roadmap e fala com utilizadores' }, { papel: 'dev', responsabilidades: 'Constrói a PWA' }, { papel: 'design', responsabilidades: 'Jornadas e interface' }]
    };
    return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(json) }] };
  } } } };
}
let ultimoLink = null;
const links = {};   // email → redirect_to pedido no último link mágico dessa conta
// CORS: só origens locais (a Casca e o Veredicto em dev, em qualquer porta)
const RE_LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
let origemPedido = null;

function contaPorEmail(email) {
  email = email.toLowerCase();
  let u = Object.values(db.users).find((x) => x.email === email);
  if (!u) { u = { id: crypto.randomUUID(), email }; db.users[u.id] = u; db.perfis[u.id] = email.split('@')[0]; }
  return u;
}
function quem(req) {
  const m = /^Bearer tok\.(.+)$/.exec(req.headers.authorization || '');
  return m ? Object.values(db.users).find((u) => u.email === m[1]) || null : null;
}
const monco = (u) => !!u && u.email.endsWith('@monco.io');
const acesso = (u, p) => { const m = db.membros.find((x) => x.projecto === p && x.conta === u.id); return m ? m.acesso : null; };
const ehMembro = (u, p) => monco(u) && !!acesso(u, p);
const ehDono = (u, p) => monco(u) && acesso(u, p) === 'dono';

function enviar(res, status, corpo, extra) {
  res.writeHead(status, Object.assign({ 'Content-Type': 'application/json' }, cors(), extra || {}));
  res.end(corpo === undefined ? '' : JSON.stringify(corpo));
}
function cors() { return origemPedido && RE_LOCAL.test(origemPedido) ? { 'Access-Control-Allow-Origin': origemPedido, Vary: 'Origin' } : { Vary: 'Origin' }; }
function filtro(q, campo) { const v = q.get(campo); return v && v.startsWith('eq.') ? v.slice(3) : null; }
function tokens(u) { return { access_token: 'tok.' + u.email, refresh_token: 'rt.' + u.email, expires_in: 3600, token_type: 'bearer', user: u }; }
function seleccionar(linhas, q) {
  const s = q.get('select');
  if (!s || s === '*') return linhas;
  const cs = s.split(',');
  return linhas.map((l) => Object.fromEntries(cs.map((c) => [c, l[c]])));
}

function lerCorpo(req) {
  return new Promise((ok) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => { try { ok(b ? JSON.parse(b) : {}); } catch (e) { ok({}); } }); });
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const q = url.searchParams;
  origemPedido = req.headers.origin || null;
  if (req.method === 'OPTIONS') {
    res.writeHead(204, Object.assign({ 'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE', 'Access-Control-Allow-Headers': 'apikey,authorization,content-type,prefer' }, cors()));
    return res.end();
  }
  const corpo = await lerCorpo(req);
  origemPedido = req.headers.origin || null;   // de novo depois do await: daqui para baixo tudo é síncrono
  const u = quem(req);
  const p = url.pathname;

  // ── auth ──
  if (p === '/auth/v1/otp') {
    const email = String(corpo.email || '').toLowerCase();
    ultimoLink = { email, redirect: q.get('redirect_to') };
    links[email] = q.get('redirect_to');
    console.log('link mágico (falso) para', email, '→ http://127.0.0.1:' + PORTA + '/falso/entrar?email=' + encodeURIComponent(email), '(volta a', q.get('redirect_to') + ')');
    return enviar(res, 200, {});
  }
  if (p === '/falso/entrar') {
    const email = (q.get('email') || (ultimoLink && ultimoLink.email) || '').toLowerCase();
    const destino = q.get('redirect') || links[email] || (ultimoLink && ultimoLink.redirect);
    if (!email || !destino || !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(destino)) return enviar(res, 400, { message: 'email e redirect local obrigatórios' });
    const t = tokens(contaPorEmail(email));
    res.writeHead(302, { Location: destino + '#access_token=' + t.access_token + '&expires_in=3600&refresh_token=' + t.refresh_token + '&token_type=bearer&type=magiclink' });
    return res.end();
  }
  if (p === '/auth/v1/user') return u ? enviar(res, 200, u) : enviar(res, 401, { msg: 'invalid JWT' });
  if (p === '/auth/v1/token') {
    const m = /^rt\.(.+)$/.exec(corpo.refresh_token || '');
    const v = m && Object.values(db.users).find((x) => x.email === m[1]);
    return v ? enviar(res, 200, tokens(v)) : enviar(res, 400, { error_description: 'Invalid Refresh Token' });
  }
  if (p === '/auth/v1/logout') return enviar(res, 204);
  // a função `extrair-pitch` lê a chave com a service role (aqui: «falsa-service»)
  if (p === '/rest/v1/rpc/chave_ia_de') {
    if (req.headers.authorization !== 'Bearer ' + SERVICE) return enviar(res, 403, { message: 'só a service role' });
    return enviar(res, 200, db.chaves[corpo.p_conta] || null);
  }
  if (!u) return enviar(res, 401, { message: 'JWT expired' });

  // ── IA: chave da conta e a edge function (corre o nucleo.mjs verdadeiro, com um Claude de mentira) ──
  if (p === '/rest/v1/rpc/tenho_chave_ia') return enviar(res, 200, !!db.chaves[u.id]);
  if (p === '/rest/v1/rpc/guardar_chave_ia') {
    if (!monco(u)) return enviar(res, 403, { code: '42501', message: 'só contas @monco.io' });
    const k = String(corpo.p_chave || '');
    if (k.length < 20 || k.length > 400) return enviar(res, 400, { code: '22023', message: 'chave inválida' });
    db.chaves[u.id] = k;
    return enviar(res, 200, { ok: true });
  }
  if (p === '/rest/v1/rpc/apagar_chave_ia') { delete db.chaves[u.id]; return enviar(res, 200, { ok: true }); }
  if (p === '/functions/v1/extrair-pitch') {
    const n = await import(pathToFileURL(path.join(__dirname, '../../supabase/functions/extrair-pitch/nucleo.mjs')).href);
    const pedido = new Request('http://falso/functions/v1/extrair-pitch', { method: 'POST', headers: { authorization: req.headers.authorization || '', 'content-type': 'application/json' }, body: JSON.stringify(corpo) });
    const r = await n.tratar(pedido, {
      env: { SUPABASE_URL: 'http://127.0.0.1:' + PORTA, SUPABASE_ANON_KEY: 'falsa', SUPABASE_SERVICE_ROLE_KEY: SERVICE, ANTHROPIC_API_KEY: SEM_CHAVE_MONCO ? '' : 'falsa-chave-do-monco-000000' },
      fetch, claude: claudeFalso
    });
    const texto = await r.text();
    origemPedido = req.headers.origin || null;
    res.writeHead(r.status, Object.assign({ 'Content-Type': 'application/json' }, cors()));
    return res.end(texto);
  }

  // ── RPC ──
  if (p === '/rest/v1/rpc/gravar_fatia') {
    const m = db.membros.find((x) => x.projecto === corpo.p_projecto && x.conta === u.id);
    if (!monco(u) || !m || m.acesso === 'leitor' || !m.apps.includes(corpo.p_app)) return enviar(res, 403, { code: '42501', message: 'sem permissão para escrever em ' + corpo.p_app });
    const f = db.fatias.find((x) => x.projecto === corpo.p_projecto && x.app === corpo.p_app);
    if (f.versao !== corpo.p_versao_lida) return enviar(res, 200, { ok: false, conflito: true, versao: f.versao, dados: f.dados, por: f.por, em: f.em });
    Object.assign(f, { dados: corpo.p_dados, versao: f.versao + 1, por: u.id, em: new Date().toISOString() });
    return enviar(res, 200, { ok: true, versao: f.versao });
  }
  if (p === '/rest/v1/rpc/adicionar_membro') {
    if (!ehDono(u, corpo.p_projecto)) return enviar(res, 403, { code: '42501', message: 'só o dono adiciona membros' });
    if (!String(corpo.p_email).toLowerCase().endsWith('@monco.io')) return enviar(res, 400, { code: '22023', message: 'só contas @monco.io' });
    const v = Object.values(db.users).find((x) => x.email === String(corpo.p_email).toLowerCase());
    if (!v) return enviar(res, 200, { ok: false, erro: 'essa conta ainda não entrou no monco' });
    const m = db.membros.find((x) => x.projecto === corpo.p_projecto && x.conta === v.id);
    if (m) m.acesso = corpo.p_acesso; else db.membros.push({ projecto: corpo.p_projecto, conta: v.id, acesso: corpo.p_acesso, apps: APPS.slice() });
    return enviar(res, 200, { ok: true, conta: v.id });
  }

  // ── tabelas ──
  const tabela = p.replace('/rest/v1/', '');
  if (tabela === 'projectos') {
    if (req.method === 'POST') {
      if (!monco(u)) return enviar(res, 403, { code: '42501', message: 'new row violates row-level security policy for table "projectos"' });
      const pr = { id: crypto.randomUUID(), nome: String(corpo.nome || '').slice(0, 80), criado_por: u.id, criado_em: new Date().toISOString(), arquivado: false };
      db.projectos.push(pr);
      db.membros.push({ projecto: pr.id, conta: u.id, acesso: 'dono', apps: APPS.slice() });
      const vazio = { casca: { canvas: { nome: pr.nome }, equipa: [] }, roadmaps: { app: 'roadmaps', version: 1, current: null, roadmaps: [] }, taskboards: { boards: [] }, diagramico: { diagramas: [] }, veredicto: { app: 'veredicto', versao: 1, hipoteses: [], decisoes: [] } };
      APPS.forEach((a) => db.fatias.push({ projecto: pr.id, app: a, dados: vazio[a], versao: 1, por: u.id, em: pr.criado_em }));
      return enviar(res, 201, seleccionar([pr], q));
    }
    const id = filtro(q, 'id');
    if (req.method === 'PATCH') { const pr = db.projectos.find((x) => x.id === id); if (pr && ehDono(u, id)) Object.assign(pr, corpo); return enviar(res, 204); }
    let ls = db.projectos.filter((x) => monco(u) && (x.criado_por === u.id || ehMembro(u, x.id)));
    if (id) ls = ls.filter((x) => x.id === id);
    if (q.get('arquivado') === 'is.false') ls = ls.filter((x) => !x.arquivado);
    ls.sort((a, b) => b.criado_em.localeCompare(a.criado_em));
    return enviar(res, 200, seleccionar(ls, q));
  }
  if (tabela === 'fatias') { const pr = filtro(q, 'projecto'); return enviar(res, 200, seleccionar(db.fatias.filter((x) => x.projecto === pr && ehMembro(u, pr)), q)); }
  if (tabela === 'membros') {
    const pr = filtro(q, 'projecto'), conta = filtro(q, 'conta');
    if (req.method === 'PATCH') { const m = db.membros.find((x) => x.projecto === pr && x.conta === conta); if (m && ehDono(u, pr)) { m.acesso = corpo.acesso; return enviar(res, 200, [m]); } return enviar(res, 200, []); }
    if (req.method === 'DELETE') { const i = db.membros.findIndex((x) => x.projecto === pr && x.conta === conta && (ehDono(u, pr) || conta === u.id)); const r = i >= 0 ? db.membros.splice(i, 1) : []; return enviar(res, 200, r); }
    return enviar(res, 200, seleccionar(db.membros.filter((x) => x.projecto === pr && (!conta || x.conta === conta) && ehMembro(u, pr)), q));
  }
  if (tabela === 'perfis') {
    const m = /^in\.\((.*)\)$/.exec(q.get('conta') || '');
    const contas = m ? m[1].split(',').map(decodeURIComponent) : [];
    return enviar(res, 200, contas.filter((c) => db.perfis[c] !== undefined && (c === u.id || db.membros.some((a) => a.conta === u.id && db.membros.some((b) => b.projecto === a.projecto && b.conta === c)))).map((c) => ({ conta: c, nome: db.perfis[c] })));
  }
  return enviar(res, 404, { message: 'sem rota no Supabase falso: ' + req.method + ' ' + p });
}).listen(PORTA, '127.0.0.1', () => {
  console.log('Supabase falso em http://127.0.0.1:' + PORTA);
  if (SEMENTE) semear();
});

function semear() {
  const dono = contaPorEmail('dono@monco.io'), editor = contaPorEmail('editor@monco.io'), leitor = contaPorEmail('leitor@monco.io');
  const pr = { id: '5e3e47e0-0000-4000-8000-000000000001', nome: 'Projecto semente', criado_por: dono.id, criado_em: new Date().toISOString(), arquivado: false };
  db.projectos.push(pr);
  db.membros.push(
    { projecto: pr.id, conta: dono.id, acesso: 'dono', apps: APPS.slice() },
    { projecto: pr.id, conta: editor.id, acesso: 'editor', apps: APPS.slice() },
    { projecto: pr.id, conta: leitor.id, acesso: 'leitor', apps: APPS.slice() }
  );
  const dados = {
    casca: { canvas: { nome: pr.nome }, equipa: [] },
    roadmaps: { app: 'roadmaps', version: 1, current: 'rmp_semente', roadmaps: [{ id: 'rmp_semente', name: pr.nome, now: [{ id: 'fea_semente01', title: 'Primeiro roadmap' }], next: [{ id: 'fea_semente02', title: 'Partilhar o roadmap' }], later: [], shipped: [], releases: [] }] },
    taskboards: { boards: [
      { id: 'inc_semente01', name: 'Incremento 1 — primeiro roadmap', createdAt: pr.criado_em, tipo: 'incremento', feature: null, objectivo: 'Primeiro roadmap em menos de 10 min', inicio: '2026-11-09', fim: '2026-11-20', cards: [] },
      { id: 'brd_ideias01', name: 'Ideias soltas', createdAt: pr.criado_em, tipo: 'idear', cards: [] }
    ] },
    diagramico: { diagramas: [] },
    veredicto: { app: 'veredicto', versao: 1, hipoteses: [], decisoes: [] }
  };
  APPS.forEach((a) => db.fatias.push({ projecto: pr.id, app: a, dados: dados[a], versao: 1, por: dono.id, em: pr.criado_em }));
  console.log('semente: «' + pr.nome + '» ' + pr.id + ' · dono@monco.io (dono), editor@monco.io, leitor@monco.io');
}
