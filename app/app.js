import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm'
import { parseTikTok, parseWeekly, isWeeklyPrint, isMonthPrint, parseMonth, mergeMonth } from './tiktok.js?v=__V__'
import { readEach } from './ocr.js?v=__V__'
import { WITHDRAW_FEE_USD, livePct, daysPct, weekStartOf, weekEndOf, weekDays, payoutRate, ledger, monthEarned, limitFor, LIMIT_TIERS, lifetime } from './rewards.js?v=__V__'

// A chave anon é pública por design; os dados são protegidos pelo RLS (supabase/schema.sql).
const SUPABASE_URL = 'https://tolmprwwnishdohhhuad.supabase.co'
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRvbG1wcnd3bmlzaGRvaGhodWFkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI2MzA4NjEsImV4cCI6MjEwODIwNjg2MX0.iOfEVjMH8bIQNr9V6Y8CGJA4xsUWpJ0oomNnzAXtfdA'

const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY)

const app = document.getElementById('app')
const sheet = document.getElementById('sheet')
const toastEl = document.getElementById('toast')

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const brl = v => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(v) || 0)
const usd = v => 'US$ ' + new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(v) || 0)
const int = v => new Intl.NumberFormat('pt-BR').format(Number(v) || 0)
const today = () => new Date().toLocaleDateString('sv-SE')
const fmtDate = d => d ? new Date(d + 'T12:00').toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' }) : ''
const fmtDateTime = d => d ? new Date(d).toLocaleString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''
const toLocalInput = iso => { const d = new Date(iso); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16) }
const hours = min => { const m = Number(min) || 0; return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}` }

const LIVE_STATUS = { planejada: 'Planejada', feita: 'Feita', cancelada: 'Cancelada' }
const VIDEO_STATUS = { ideia: 'Ideia', roteiro: 'Roteiro', gravado: 'Gravado', postado: 'Postado' }
const PAY_STATUS = { pendente: 'Pendente', pago: 'Pago' }
const PAY_KIND = { entrada: 'Entrada (R$)', saida: 'Saída (R$)', saque: 'Saque TikTok (US$)' }


const ENTITIES = {
  lives: {
    table: 'lives', title: 'Lives', single: 'live', order: ['date', false], importer: true,
    fields: [
      { key: 'title', label: 'Título da live', type: 'text', upper: true },
      { key: 'date', label: 'Data', type: 'date', required: true, half: true },
      { key: 'duration_min', label: 'Duração (min)', type: 'int', half: true },
      { key: 'rewards_usd', label: 'Recompensas (US$)', type: 'money', half: true },
      { key: 'diamonds', label: 'Diamantes', type: 'int', half: true },
      { key: 'views', label: 'Visualizações', type: 'int', half: true },
      { key: 'unique_viewers', label: 'Espectadores únicos', type: 'int', half: true },
      { key: 'active_viewers', label: 'Espectadores ativos', type: 'int', half: true },
      { key: 'avg_watch_sec', label: 'Tempo médio (s)', type: 'int', half: true },
      { key: 'peak_viewers', label: 'Pico simultâneo', type: 'int', half: true },
      { key: 'avg_viewers', label: 'Média simultânea', type: 'int', half: true },
      { key: 'new_followers', label: 'Novos seguidores', type: 'int', half: true },
      { key: 'gifters', label: 'Presenteadores', type: 'int', half: true },
      { key: 'comments', label: 'Comentários', type: 'int', half: true },
      { key: 'shares', label: 'Compartilhamentos', type: 'int', half: true },
      { key: 'likes', label: 'Curtidas', type: 'int' },
      { key: 'notes', label: 'Observações', type: 'textarea' },
    ],
    item: r => ({
      title: r.title || fmtDate(r.date),
      meta: [r.title && fmtDate(r.date), r.duration_min && hours(r.duration_min), r.new_followers != null && `+${int(r.new_followers)} seg.`].filter(Boolean).join(' · '),
      value: r.rewards_usd != null ? usd(r.rewards_usd) : '',
    }),
  },
  payments: {
    table: 'payments', title: 'Pagamentos', single: 'pagamento', order: ['date', false],
    fields: [
      { key: 'description', label: 'Descrição', type: 'text', required: true },
      { key: 'amount', label: 'Valor', type: 'money', required: true, half: true },
      { key: 'date', label: 'Data', type: 'date', required: true, default: today, half: true },
      { key: 'kind', label: 'Tipo', type: 'select', options: PAY_KIND, default: () => 'entrada', half: true },
      { key: 'status', label: 'Status', type: 'select', options: PAY_STATUS, default: () => 'pendente', half: true },
      { key: 'notes', label: 'Observações', type: 'textarea' },
    ],
    item: r => ({
      title: r.description,
      meta: `${fmtDate(r.date)} · ${r.kind === 'saque' ? 'Saque TikTok · ' : ''}${PAY_STATUS[r.status]}`,
      value: r.kind === 'saque' ? usd(r.amount) : `${r.kind === 'saida' ? '−' : '+'}${brl(r.amount)}`,
      tone: r.status === 'pendente' ? 'warn' : r.kind === 'saida' ? 'neg' : 'pos',
    }),
  },
  videos: {
    table: 'video_plans', title: 'Vídeos', single: 'plano de vídeo', order: ['created_at', false],
    fields: [
      { key: 'title', label: 'Título', type: 'text', required: true },
      { key: 'status', label: 'Status', type: 'select', options: VIDEO_STATUS, default: () => 'ideia', half: true },
      { key: 'due_date', label: 'Prazo', type: 'date', half: true },
      { key: 'idea', label: 'Ideia / gancho', type: 'textarea' },
      { key: 'plan', label: 'Plano de ação', type: 'textarea', rows: 6 },
    ],
    item: r => ({
      title: r.title,
      meta: [VIDEO_STATUS[r.status], r.due_date && `prazo ${fmtDate(r.due_date)}`].filter(Boolean).join(' · '),
      tag: r.status,
    }),
  },
  agenda: {
    table: 'live_plans', title: 'Agenda', single: 'live planejada', order: ['scheduled_at', true],
    fields: [
      { key: 'theme', label: 'Tema', type: 'text', required: true },
      { key: 'scheduled_at', label: 'Quando', type: 'datetime', required: true },
      { key: 'status', label: 'Status', type: 'select', options: LIVE_STATUS, default: () => 'planejada', half: true },
      { key: 'goal', label: 'Meta', type: 'text', half: true },
      { key: 'checklist', label: 'Checklist / roteiro', type: 'textarea', rows: 6 },
      { key: 'notes', label: 'Observações', type: 'textarea' },
    ],
    item: r => ({
      title: r.theme,
      meta: [fmtDateTime(r.scheduled_at), r.goal && `meta: ${r.goal}`].filter(Boolean).join(' · '),
      tag: r.status,
    }),
  },
}

// Tabelas usadas só pela aba Recompensas (sem formulário genérico)
ENTITIES.withdrawals = { table: 'withdrawals', order: ['created_at', false] }
ENTITIES.snapshots = { table: 'reward_snapshots', order: ['taken_at', false] }
ENTITIES.summaries = { table: 'month_summaries', order: ['month', false], optional: true }   // resumo do mês (migração 005)
ENTITIES.goals = { table: 'goals', order: ['month', false], optional: true }   // meta de diamantes do mês (migração 004)
ENTITIES.videoPosts = { table: 'video_posts', order: ['date', false], optional: true }   // vídeos postados por dia (migração 006)

// Ícones (traço) usados nas telas
const IC = {
  text: '<rect class="d" x="5" y="3" width="14" height="18" rx="4"/><rect x="5" y="3" width="14" height="18" rx="4"/><path d="M8.5 8h7M8.5 12h7M8.5 16h4"/>',
  copy: '<rect class="d" x="8" y="8" width="12" height="12" rx="4"/><rect x="8" y="8" width="12" height="12" rx="4"/><path d="M16 8V6.5A2.5 2.5 0 0 0 13.5 4h-7A2.5 2.5 0 0 0 4 6.5v7A2.5 2.5 0 0 0 6.5 16H8"/>',
  target: '<circle class="d" cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/>',
  pen: '<path class="d" d="M4 19v-2.5L15.5 5a2.1 2.1 0 0 1 3 3L7.5 20H5a1 1 0 0 1-1-1z"/><path d="M4 19v-2.5L15.5 5a2.1 2.1 0 0 1 3 3L7.5 20H5a1 1 0 0 1-1-1zM13.5 7l3 3"/>',
  home: '<path class="d" d="M5 10.5l5.6-4.6a2.2 2.2 0 0 1 2.8 0L19 10.5V19a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 19z"/><path d="M3.5 11.7l7.1-5.8a2.2 2.2 0 0 1 2.8 0l7.1 5.8M5 10.5V19a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19v-8.5M10 20.5v-4.5a2 2 0 0 1 4 0v4.5"/>',
  live: '<rect class="d" x="9" y="3" width="6" height="11" rx="4.5"/><rect x="9" y="3" width="6" height="11" rx="4.5"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M9 21h6"/>',
  stats: '<rect x="4" y="12" width="4" height="8" rx="2"/><rect class="d" x="10" y="4" width="4" height="16" rx="2"/><rect x="10" y="4" width="4" height="16" rx="2"/><rect x="16" y="9" width="4" height="11" rx="2"/>',
  gem: '<path class="d" d="M7.6 4.5h8.8a1.5 1.5 0 0 1 1.2.6l2.7 3.5a1.2 1.2 0 0 1-.05 1.5l-7.1 8.6a1.5 1.5 0 0 1-2.3 0L3.75 10.1a1.2 1.2 0 0 1-.05-1.5l2.7-3.5a1.5 1.5 0 0 1 1.2-.6z"/><path d="M7.6 4.5h8.8a1.5 1.5 0 0 1 1.2.6l2.7 3.5a1.2 1.2 0 0 1-.05 1.5l-7.1 8.6a1.5 1.5 0 0 1-2.3 0L3.75 10.1a1.2 1.2 0 0 1-.05-1.5l2.7-3.5a1.5 1.5 0 0 1 1.2-.6zM3.6 9.3h16.8M10.3 4.5 8.7 9.3 12 18.6l3.3-9.3-1.6-4.8"/>',
  cam: '<path class="d" d="M4 8.5A2.5 2.5 0 0 1 6.5 6H8l1.5-2h5L16 6h1.5A2.5 2.5 0 0 1 20 8.5v9a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5z"/><path d="M4 8.5A2.5 2.5 0 0 1 6.5 6H8l1.5-2h5L16 6h1.5A2.5 2.5 0 0 1 20 8.5v9a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5z"/><circle cx="12" cy="13" r="3.5"/>',
  plus: '<path d="M12 5.5v13M5.5 12h13"/>',
  usd: '<circle class="d" cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="9"/><path d="M14.6 9.3c-.5-.8-1.4-1.3-2.6-1.3-1.5 0-2.6.8-2.6 1.9 0 2.7 5.2 1.3 5.2 4.2 0 1.1-1.1 1.9-2.6 1.9-1.2 0-2.2-.5-2.7-1.3M12 6.5V8M12 16v1.5"/>',
  clock: '<circle class="d" cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="9"/><path d="M12 7.5V12l3 2"/>',
  user: '<circle class="d" cx="12" cy="8" r="4"/><circle cx="12" cy="8" r="4"/><path d="M4.5 20c1.2-3.6 4-5.5 7.5-5.5s6.3 1.9 7.5 5.5"/>',
  eye: '<path class="d" d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
  heart: '<path class="d" d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7a4.3 4.3 0 0 1 7.5 2.8C19.5 15.4 12 20 12 20z"/><path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7a4.3 4.3 0 0 1 7.5 2.8C19.5 15.4 12 20 12 20z"/>',
  flame: '<path class="d" d="M12 21c-3.9 0-6.5-2.7-6.5-6.2 0-3.9 3.3-5.8 4.3-9.8 2.4 1.6 3.2 3.9 3.2 3.9s1.1-1 1.5-2.6c2.3 1.9 4 4.7 4 8.5 0 3.5-2.6 6.2-6.5 6.2z"/><path d="M12 21c-3.9 0-6.5-2.7-6.5-6.2 0-3.9 3.3-5.8 4.3-9.8 2.4 1.6 3.2 3.9 3.2 3.9s1.1-1 1.5-2.6c2.3 1.9 4 4.7 4 8.5 0 3.5-2.6 6.2-6.5 6.2zM12 21c-1.6 0-2.7-1.1-2.7-2.6 0-1.7 1.5-2.5 2.7-4.1 1.2 1.6 2.7 2.4 2.7 4.1 0 1.5-1.1 2.6-2.7 2.6z"/>',
  trophy: '<path class="d" d="M8.5 4h7a1 1 0 0 1 1 1v4.5a4.5 4.5 0 0 1-9 0V5a1 1 0 0 1 1-1z"/><path d="M8.5 4h7a1 1 0 0 1 1 1v4.5a4.5 4.5 0 0 1-9 0V5a1 1 0 0 1 1-1zM7.5 6H5.5a2.5 2.5 0 0 0 2.4 3.6M16.5 6h2a2.5 2.5 0 0 1-2.4 3.6M12 14v3M10 17h4a1 1 0 0 1 1 .9l.3 1.6a.8.8 0 0 1-.8 1H9.5a.8.8 0 0 1-.8-1l.3-1.6a1 1 0 0 1 1-.9z"/>',
  cal: '<rect class="d" x="3.5" y="5" width="17" height="15.5" rx="4.5"/><rect x="3.5" y="5" width="17" height="15.5" rx="4.5"/><path d="M3.5 10h17M8 3v4M16 3v4M8 14h.01M12 14h.01M16 14h.01"/>',
  shield: '<path class="d" d="M11.3 3.8a2 2 0 0 1 1.4 0L18 5.7a1.5 1.5 0 0 1 1 1.4v4.4c0 4.6-3 7.9-7 9-4-1.1-7-4.4-7-9V6z"/><path d="M11.3 3.8a2 2 0 0 1 1.4 0L18 5.7a1.5 1.5 0 0 1 1 1.4v4.4c0 4.6-3 7.9-7 9-4-1.1-7-4.4-7-9V6zM9 12l2 2 4-4"/>',
  chev: '<path d="M9.5 6l6 6-6 6"/>',
  back: '<path d="M14.5 6 8.5 12l6 6"/>',
  bank: '<rect class="d" x="3" y="6.5" width="18" height="13.5" rx="4.5"/><rect x="3" y="6.5" width="18" height="13.5" rx="4.5"/><path d="M6.5 6.5V6a2 2 0 0 1 2.4-2l8.6 1.6M21 11.5h-3.5a1.75 1.75 0 0 0 0 3.5H21"/>',
}
const ic = k => `<svg viewBox="0 0 24 24">${IC[k]}</svg>`

const TABS = [
  { id: 'home', label: 'Início', icon: 'home' },
  { id: 'lives', label: 'Lives', icon: 'live' },
  { id: 'stats', label: 'Estatísticas', icon: 'stats' },
  { id: 'rewards', label: 'Recompensas', icon: 'gem' },
]

const state = { tab: 'home', rtab: 'saldo', lmonth: null, lsort: 'data', wmonth: null, smonth: null, data: {}, rate: readCachedRate() }

function readCachedRate() {
  try { return JSON.parse(localStorage.getItem('usd-brl')) } catch { return null }
}

// Dólar comercial do dia: AwesomeAPI (gratuita, sem chave, atualiza o dia todo).
// Se ela falhar, a reserva é a PTAX do Banco Central, a cotação oficial (só em dias úteis).
const RATE_SOURCES = [
  async () => {
    const res = await fetch('https://economia.awesomeapi.com.br/json/last/USD-BRL')
    const q = (await res.json()).USDBRL
    return { commercial: Number(q.bid), at: q.create_date, source: 'AwesomeAPI' }
  },
  async () => {
    const day = d => `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}-${d.getFullYear()}`
    const end = new Date()
    const start = new Date(end.getTime() - 7 * 864e5)   // fins de semana e feriados não têm PTAX
    const url = 'https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata/CotacaoDolarPeriodo(dataInicial=@dataInicial,dataFinalCotacao=@dataFinalCotacao)'
      + `?@dataInicial='${day(start)}'&@dataFinalCotacao='${day(end)}'&$format=json&$orderby=dataHoraCotacao%20desc&$top=1`
    const q = (await (await fetch(url)).json()).value[0]
    return { commercial: Number(q.cotacaoVenda), at: q.dataHoraCotacao, source: 'Banco Central' }
  },
]

async function loadRate() {
  for (const source of RATE_SOURCES) {
    try {
      const rate = await source()
      if (!(rate.commercial > 0)) continue
      state.rate = rate
      try { localStorage.setItem('usd-brl', JSON.stringify(rate)) } catch {}
      return rate
    } catch {
      // tenta a próxima fonte
    }
  }
  // Sem internet: segue com a última cotação salva
  return state.rate
}

function toast(msg) {
  // com uma janela aberta, o aviso precisa estar dentro dela para aparecer por cima
  ;(sheet.open && !sheet.classList.contains('closing') ? sheet : document.body).append(toastEl)
  toastEl.textContent = msg
  toastEl.classList.add('show')
  clearTimeout(toast.t)
  toast.t = setTimeout(() => toastEl.classList.remove('show'), 2600)
}

async function load(name) {
  const e = ENTITIES[name]
  const { data, error } = await sb.from(e.table).select('*').order(e.order[0], { ascending: e.order[1] })
  if (error) {
    // tabela opcional ainda não criada no banco (ex.: metas antes da migração 004): segue sem ela
    if (e.optional) return (state.data[name] = state.data[name] || [])
    toast('Erro ao carregar: ' + error.message); return state.data[name] || []
  }
  // títulos de lives sempre em maiúsculas, inclusive os salvos antes dessa regra
  if (name === 'lives') for (const l of data) if (l.title) l.title = l.title.toLocaleUpperCase('pt-BR')
  return (state.data[name] = data)
}

// ---------- Login ----------

function renderLogin() {
  app.innerHTML = `
    <main class="login">
      <h1>My <span>Stats</span></h1>
      <p class="muted">Entre com o seu usuário do Supabase.</p>
      <form id="login" class="stack">
        <label class="field"><span>E-mail</span><input name="email" type="email" autocomplete="username" required></label>
        <label class="field"><span>Senha</span><input name="password" type="password" autocomplete="current-password" required></label>
        <button class="btn primary" type="submit">Entrar</button>
      </form>
    </main>`
  document.getElementById('login').addEventListener('submit', async ev => {
    ev.preventDefault()
    const f = new FormData(ev.target)
    const btn = ev.target.querySelector('button')
    btn.disabled = true
    const { error } = await sb.auth.signInWithPassword({ email: f.get('email'), password: f.get('password') })
    btn.disabled = false
    if (error) toast('Não foi possível entrar: ' + error.message)
  })
}

// ---------- Shell ----------

function renderShell() {
  app.innerHTML = `
    <header class="top"><div><small id="kicker"></small><h1 id="title"></h1></div>
      <div class="top-actions">
        <button id="prints" class="ibtn" aria-label="Mandar prints">${ic('cam')}<span>Prints</span><i class="due" hidden></i></button>
      </div></header>
    <main id="view"></main>
    <nav class="tabs">${TABS.map(t => `
      <button data-tab="${t.id}" aria-label="${t.label}">${ic(t.icon)}<span>${t.label}</span></button>`).join('')}
    </nav>`
  app.querySelector('.tabs').addEventListener('click', ev => {
    const b = ev.target.closest('button[data-tab]')
    if (b) go(b.dataset.tab)
  })
  document.getElementById('prints').addEventListener('click', openPrints)
  go(state.tab)
}

// Puxar pra atualizar: no topo da tela, arrastar pra baixo mostra um diamante girando e busca os dados de novo
{
  const ptr = document.createElement('div'); ptr.className = 'ptr'
  let y0 = null, dy = 0, busy = false
  const set = d => { ptr.style.opacity = Math.min(d / 70, 1); ptr.style.transform = `translateY(${Math.min(d * 0.5, 50)}px) scale(${0.6 + Math.min(d / 200, 0.4)}) rotate(${d * 3}deg)` }
  addEventListener('touchstart', e => { if (scrollY <= 0 && !sheet.open && !busy && signedIn) { y0 = e.touches[0].clientY; dy = 0 } }, { passive: true })
  addEventListener('touchmove', e => {
    if (y0 == null) return
    dy = Math.max(0, e.touches[0].clientY - y0)
    if (dy > 6) { if (!ptr.isConnected) { ptr.innerHTML = ic('gem'); document.body.append(ptr) } set(dy) }
  }, { passive: true })
  addEventListener('touchend', async () => {
    if (y0 == null) return
    y0 = null
    if (!ptr.isConnected) return
    ptr.style.transition = 'transform .35s var(--ease), opacity .35s'
    if (dy > 90) {
      busy = true; set(90); ptr.classList.add('spin')
      await Promise.all([reload(), new Promise(r => setTimeout(r, 700))])
      ptr.classList.remove('spin'); busy = false
    }
    set(0)
    setTimeout(() => { ptr.style.transition = ''; if (!busy) ptr.remove() }, 380)
  })
}

// Parallax dos doodles do fundo: só mexe enquanto rola, e fica parado com "Reduzir movimento"
{
  const still = matchMedia('(prefers-reduced-motion: reduce)')
  let ticking = false
  // camada própria: mexer só no transform dela não obriga o navegador a recalcular a página inteira
  const layer = document.createElement('div')
  layer.className = 'doodles'
  layer.setAttribute('aria-hidden', 'true')
  document.body.prepend(layer)
  addEventListener('scroll', () => {
    if (still.matches || ticking) return
    ticking = true
    requestAnimationFrame(() => {
      const y = scrollY
      layer.style.transform = `translate3d(${(-y * 0.18) % 180}px, ${(-y * 0.07) % 180}px, 0)`
      ticking = false
    })
  }, { passive: true })
}

// O que cada aba precisa do banco
const NEEDS = { home: ['lives', 'withdrawals', 'goals', 'summaries', 'snapshots'], career: ['lives', 'withdrawals', 'goals', 'summaries'], live: ['lives', 'withdrawals'], lives: ['lives', 'summaries'], stats: ['lives', 'withdrawals', 'summaries', 'videoPosts'], videos: ['lives', 'summaries', 'videoPosts'], rewards: ['lives', 'withdrawals', 'snapshots', 'summaries'] }
const DRAW = { home: a => renderHome(a), career: a => renderCareer(a), live: a => renderLive(a), videos: a => renderVideos(a), lives: a => renderLives(a), stats: a => renderStats(a), rewards: a => renderRewards(a) }

async function fetchFor(tab) {
  const sig = () => JSON.stringify([...NEEDS[tab].map(n => state.data[n]), state.data.settings, state.rate?.commercial])
  const before = sig()
  await Promise.all([...NEEDS[tab].map(load), tab === 'rewards' && loadSettings(), tab !== 'lives' && freshRate()])
  return sig() !== before
}

// Busca de novo e redesenha só se algo mudou, sem animação (depois de salvar, ao voltar para o app)
async function reload(tab = state.tab) {
  if (!DRAW[tab]) return
  if (await fetchFor(tab) && state.tab === tab) DRAW[tab](false)
}

const TAB_ORDER = ['home', 'career', 'lives', 'live', 'stats', 'videos', 'rewards']
// páginas extras: para onde a pílula flutuante de voltar leva
const BACK = { career: ['home', 'Início'], live: ['lives', 'Lives'], videos: ['stats', 'Estatísticas'] }
const pill = document.createElement('button')
pill.type = 'button'; pill.className = 'lx-backf'; pill.hidden = true
pill.addEventListener('click', () => go(pill.dataset.to))
function backPill(tab) {
  const t = BACK[tab]
  pill.hidden = !t; pill.classList.remove('on')
  if (!t) return
  pill.dataset.to = t[0]; pill.setAttribute('aria-label', `Voltar para ${t[1]}`)
  pill.innerHTML = `${ic('back')}<span>${t[1]}</span>`
  if (!pill.isConnected) document.body.append(pill)
}
// a pílula aparece quando o botão de voltar do topo sai da tela
{
  let tick = false
  addEventListener('scroll', () => {
    if (tick || pill.hidden) return
    tick = true
    requestAnimationFrame(() => { tick = false; pill.classList.toggle('on', scrollY > 90) })
  }, { passive: true })
}   // a Carreira abre pelo Início; a página da live, pela Lives
const DEEP = ['home', 'career', 'lives', 'live', 'stats', 'videos', 'rewards']   // telas já no verde mais fundo (a faixa atrás do relógio acompanha)
const LUXE = ['home', 'career', 'lives', 'live', 'stats', 'videos', 'rewards']   // telas com o topo esmeralda de ponta a ponta (sem o cabeçalho de sempre)
function go(tab) {
  const from = TAB_ORDER.indexOf(state.tab), to = TAB_ORDER.indexOf(tab)
  const v = document.getElementById('view')
  v.classList.remove('slide-l', 'slide-r')
  if (from !== to) { void v.offsetWidth; v.classList.add(to > from ? 'slide-r' : 'slide-l') }
  state.tab = tab
  const tabId = { career: 'home', live: 'lives', videos: 'stats' }[tab] || tab
  app.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tabId))
  app.querySelector('.tabs').style.setProperty('--ti', TABS.findIndex(t => t.id === tabId))   // o destaque desliza até a aba
  document.body.classList.toggle('luxe', LUXE.includes(tab))
  document.body.classList.toggle('deep', DEEP.includes(tab))
  miniBar(tab)
  backPill(tab)
  document.getElementById('title').textContent = { home: 'E aí, Galli!', career: 'Carreira', live: 'Live', videos: 'Vídeos', rewards: 'Recompensas', stats: 'Estatísticas' }[tab] ?? ENTITIES[tab].title
  const kicker = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })
  document.getElementById('kicker').textContent = tab === 'home' ? kicker[0].toUpperCase() + kicker.slice(1).replace('-feira', '') : ''
  window.scrollTo(0, 0)
  if (!DRAW[tab]) return renderList(tab)
  // Com dados na memória, desenha na hora (sem "Carregando…") e atualiza por trás
  const cached = NEEDS[tab].every(n => state.data[n]) && (tab !== 'rewards' || state.data.settings)
  if (cached) DRAW[tab](true)
  else document.getElementById('view').innerHTML = '<p class="muted center">Carregando…</p>'
  fetchFor(tab).then(changed => { if (state.tab === tab && (changed || !cached)) DRAW[tab](!cached) })
}

// ---------- Peças de tela ----------

const sumOf = (rows, k) => rows.reduce((a, r) => a + (Number(r[k]) || 0), 0)
const avgOf = (rows, k) => { const v = rows.map(r => Number(r[k])).filter(n => n > 0); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0 }
const brl0 = v => 'R$ ' + new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 }).format(Math.round(Number(v) || 0))
const dec = (v, d = 1) => new Intl.NumberFormat('pt-BR', { maximumFractionDigits: d, minimumFractionDigits: d }).format(v)
// números grandes com K e M: 1.963.400 → "1,96M"; 536.600 → "537K"
const compact = v => (v >= 1e6 ? `${dec(v / 1e6, 2)}M` : v >= 1e4 ? `${int(Math.round(v / 1e3))}K` : int(Math.round(v)))
const ymOf = d => d.toLocaleDateString('sv-SE').slice(0, 7)
const prevYm = ym => { const [y, m] = ym.split('-').map(Number); return ymOf(new Date(y, m - 2, 15)) }
const monthWord = ym => new Date(`${ym}-15T12:00`).toLocaleDateString('pt-BR', { month: 'long' })
const cap = t => t ? t[0].toUpperCase() + t.slice(1) : t
const weekday = d => new Date(`${d}T12:00`).toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '')

// seletores com "polegar" que desliza: --n opções, --i a escolhida
const slideTo = (el, i) => { if (el) requestAnimationFrame(() => requestAnimationFrame(() => el.style.setProperty('--i', i))) }

// ---------- Início ----------

// arco da meta: raio 152 dentro de um quadro 370×246, de baixo à esquerda (158°) até embaixo à direita, 224° de volta (f vai de 0 a 1)
const ARC_R = 152
const arcPt = (f, r = ARC_R) => { const a = (158 + 224 * Math.min(Math.max(f, 0), 1)) * Math.PI / 180; return [185 + r * Math.cos(a), 172 + r * Math.sin(a)].map(n => n.toFixed(1)) }
const arcD = (a = 0, b = 1, r = ARC_R) => `M${arcPt(a, r).join(' ')}A${r} ${r} 0 ${(b - a) * 224 > 180 ? 1 : 0} 1 ${arcPt(b, r).join(' ')}`
// verde que clareia ao longo da curva (o degradê do SVG não acompanha a volta, então são pedacinhos)
const arcColor = k => { const [a, b, t] = k < .6 ? [[38, 140, 104], [122, 214, 128], k / .6] : [[122, 214, 128], [214, 255, 170], (k - .6) / .4]; return `rgb(${a.map((x, i) => Math.round(x + (b[i] - x) * t))})` }
const arcBand = (f, w, op = 1) => {
  const n = 64, [x, y] = arcPt(0)
  return `<g fill="none" stroke-width="${w}" opacity="${op}">${Array.from({ length: n }, (_, i) => {
    const k = i / (n - 1)
    return `<path d="${arcD(i / n * f, Math.min((i + 1.35) / n, 1) * f)}" stroke="${arcColor(k)}"${op < 1 && k > .86 ? ` stroke-opacity="${((1 - k) / .14).toFixed(2)}"` : ''}/>`
  }).join('')}<circle cx="${x}" cy="${y}" r="${w / 2}" fill="${arcColor(0)}"/></g>`
}
const arcDash = f => `${(f * 100).toFixed(2)} 200`
// frac: quanto da meta; exp: onde deveria estar hoje (só com meta)
function goalArc(frac, exp, on) {
  const f = Math.min(Math.max(frac, 0), 1), at = arcPt(f)
  const ticks = Array.from({ length: 63 }, (_, i) => {
    const [x1, y1] = arcPt(i / 62, ARC_R + 15), [x2, y2] = arcPt(i / 62, ARC_R + (i % 2 ? 18.5 : 22))
    return `<line class="${i % 2 ? 'lo' : ''} ${f && i / 62 <= f ? 'on' : ''}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`
  }).join('')
  const e = exp != null ? arcPt(exp) : null
  return `<svg viewBox="0 0 370 246" aria-hidden="true">
    <defs><radialGradient id="hmGlow"><stop stop-color="#e4ffc6" stop-opacity=".75"/><stop offset="1" stop-color="#c6f59a" stop-opacity="0"/></radialGradient>
      <mask id="hmMask" maskUnits="userSpaceOnUse" x="-20" y="-20" width="410" height="290"><path class="hm-msk" d="${arcD()}" fill="none" stroke="#fff" stroke-width="70" pathLength="100" stroke-dasharray="${arcDash(f)}"/><circle cx="${arcPt(0)[0]}" cy="${arcPt(0)[1]}" r="7.5" fill="#fff"/></mask></defs>
    <g class="hm-ticks">${ticks}</g>
    <path d="${arcD()}" fill="none" stroke="#04281e" stroke-opacity=".42" stroke-width="15" stroke-linecap="round"/>
    ${f > 0 ? `<g mask="url(#hmMask)">${arcBand(f, 40, .09)}${arcBand(f, 25, .17)}${arcBand(f, 13)}
      <path d="${arcD(0, f, ARC_R + 3.5)}" fill="none" stroke="#fff" stroke-opacity=".5" stroke-width="1.6" stroke-linecap="round"/>
      <path class="hm-run" d="${arcD()}" pathLength="100" fill="none" stroke="#fff" stroke-width="11" stroke-linecap="round" opacity="0"/></g>` : ''}
    ${e ? `<circle cx="${e[0]}" cy="${e[1]}" r="5" fill="#0a4d39" stroke="#f3934f" stroke-width="3"/>` : ''}
    <g class="hm-dot" ${on ? '' : 'visibility="hidden"'} transform="translate(${at.join(' ')})"><circle r="30" fill="url(#hmGlow)"/><circle class="hm-halo" r="20" fill="#d6ffaa"/><circle r="8.5" fill="#fff"/><circle r="3.8" fill="#0f7558"/></g>
  </svg>`
}
// linha de tendência live a live (média de 3 em 3), com a média do mês passado pontilhada
function sparkline(vals, ref, down) {
  if (vals.length < 4) return ''
  const v = vals.map((_, i) => { const j = vals.slice(Math.max(0, i - 2), i + 1); return j.reduce((a, b) => a + b, 0) / j.length })
  const all = ref ? [...v, ref] : v, lo = Math.min(...all) * .82, hi = Math.max(...all) * 1.04
  if (!(hi > lo)) return ''
  const y = n => (40 - (n - lo) / (hi - lo) * 34).toFixed(1), pts = v.map((n, i) => `${(i / (v.length - 1) * 180).toFixed(1)},${y(n)}`)
  return `<svg class="hm-sp ${down ? 'dn' : ''}" viewBox="0 0 180 46" preserveAspectRatio="none" aria-hidden="true"><path d="M0,46L${pts.join('L')}L180,46z"/>${ref ? `<line x2="180" y1="${y(ref)}" y2="${y(ref)}"/>` : ''}<polyline points="${pts.join(' ')}"/></svg>`
}
const greet = () => { const h = new Date().getHours(); return h >= 5 && h < 12 ? 'Bom dia' : h >= 12 && h < 18 ? 'Boa tarde' : 'Boa noite' }
const monShort = d => d.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '')
const shortMonthYear = d => `${monShort(d)}/${d.getFullYear()}`
// 59.600 → "59,6K"; 1.963.400 → "1,96M"
const mil1 = v => (v >= 1e6 ? `${dec(v / 1e6, 2)}M` : v >= 1e3 ? `${dec(v / 1e3, 1).replace(/,0$/, '')}K` : int(Math.round(v)))
// 100.000.000 → "100M"; 2.500.000 → "2,5M"
const goalLabel = v => (v >= 1e6 ? `${dec(v / 1e6, 2).replace(/,?0+$/, '')}M` : compact(v))
// por extenso, nos marcos: "1 milhão", "25 milhões"
const millions = v => (v === 1e6 ? '1 milhão' : `${dec(v / 1e6, 2).replace(/,?0+$/, '')} milhões`)
// dólares curtos: US$ 7.853 → "US$ 7,9K"
const watchTime = v => { const t = Math.round(v); return t < 60 ? `${t} s` : `${Math.floor(t / 60)}m${String(t % 60).padStart(2, '0')}s` }
const usdK = v => (v >= 1e3 ? `US$ ${dec(v / 1e3, 1).replace(/,0$/, '')}K` : usd0(Math.round(v)))
// diamantes do mês: a mesma conta de monthStats (lives registradas ou o resumo do TikTok + lives depois dele)
const monthGems = (lives, ym) => monthStats(lives, ym).gems

// Meta do acumulado: no ritmo dos últimos 3 meses fechados, quando chega
function lifeForecast(total, lives) {
  const g = (state.data.goals || []).find(x => x.month === 'total')
  let m = prevYm(today().slice(0, 7))
  const vals = []
  for (let k = 0; k < 3; k++) { const v = monthGems(lives, m); if (v) vals.push(v); m = prevYm(m) }
  const avg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0
  const goal = Number(g?.diamonds) || 0
  const left = goal - total
  const at = n => { const d = new Date(); d.setDate(15); d.setMonth(d.getMonth() + n); return d }
  const months = goal && left > 0 && avg ? Math.ceil(left / avg) : 0
  return { goal, left, avg, nAvg: vals.length, months, at,
    when: months ? shortMonthYear(at(months)) : '', whenLong: months ? at(months).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }) : '' }
}

// cartão de live do Início: dia, título, duração e valor, diamantes e ritmo por hora
function liveCard(l, bestId, byHour, k = 0) {
  const sub = [l.duration_min && hours(l.duration_min), l.rewards_usd != null && usd(l.rewards_usd)].filter(Boolean).join(' · ')
  const best = l.id === bestId, gems = Number(l.diamonds) || 0
  return `<button type="button" class="hm-card hm-lv ${best ? 'hm-best' : ''}" style="--k:${k}" data-edit="lives" data-id="${l.id}">
    <span class="hm-dt"><b>${+l.date.slice(8)}</b><small>${esc(weekday(l.date))}</small></span>
    <span class="hm-lt"><b>${esc(l.title || fmtDate(l.date))}</b><small>${esc(sub)}</small></span>
    <span class="hm-lg"><b>${byHour ? (perHour(l) ? `${esc(mil1(perHour(l)))}/h` : '—') : l.diamonds != null ? esc(int(l.diamonds)) : '—'}</b><small>${best ? 'melhor do mês' : byHour ? esc(int(gems)) : gems && l.duration_min ? `${esc(mil1(gems / l.duration_min * 60))} por hora` : ''}</small></span>
  </button>`
}

// barrinha que desce do topo quando o arco sai da tela: total do mês, % da meta e Prints
const mini = document.createElement('div')
mini.className = 'hm-mini'; mini.hidden = true
function miniBar(tab) {
  mini.hidden = !['home', 'lives', 'stats', 'rewards'].includes(tab)
  if (mini.hidden) mini.classList.remove('on')
  if (!mini.isConnected) document.body.append(mini)
}
{
  let tick = false
  addEventListener('scroll', () => {
    if (tick || mini.hidden) return
    tick = true
    requestAnimationFrame(() => {
      tick = false
      const hero = document.querySelector('.hm-hero'), inside = hero?.querySelector('.hm-in')
      if (!inside) return mini.classList.remove('on')
      const y = scrollY + (parseFloat(hero.style.top) || 0), k = Math.min(Math.max(y, 0) / 420, 1)   // só conta depois que o topo prende
      if (!still()) { inside.style.transform = k ? `scale(${(1 - k * .09).toFixed(4)})` : ''; inside.style.opacity = k ? (1 - k * .85).toFixed(3) : '' }
      hero.classList.toggle('off', scrollY > hero.offsetHeight)   // fora da vista: para as animações do fundo
      mini.classList.toggle('on', y > 330)
    })
  }, { passive: true })
}
// topo mais alto que a tela (Lives, iPhone pequeno): ele rola até mostrar o fim e só então prende
function pinHero() {
  const hero = document.querySelector('.hm-hero')
  if (hero) hero.style.top = `${Math.min(0, innerHeight - app.querySelector('.tabs').offsetHeight + 22 - hero.offsetHeight)}px`
}
addEventListener('resize', pinHero)

function renderHome(animate) {
  const view = document.getElementById('view')
  const { lives, withdrawals } = state.data
  const goals = state.data.goals || []

  const now = new Date()
  const ym = today().slice(0, 7)
  const pym = prevYm(ym)
  const day = now.getDate()
  const ml = lives.filter(l => l.date?.startsWith(ym))
  const pAll = lives.filter(l => l.date?.startsWith(pym))
  const pSame = pAll.filter(l => +l.date.slice(8) <= day)   // mês passado até o mesmo dia
  const saques = withdrawals.filter(w => w.date?.startsWith(ym)).length

  // a mesma conta de Lives e Estatísticas (resumo do TikTok + lives depois dele), para as telas não discordarem
  const { gems, min: mins, usd: rewards } = monthStats(lives, ym)
  const net = Math.max(rewards - saques * WITHDRAW_FEE_USD, 0)
  const commercial = state.rate?.commercial
  const payout = payoutRate(withdrawals, commercial)
  const rate = payout?.rate ?? null
  const life = lifetime(lives)
  const mName = monthWord(ym), pName = monthWord(pym), pAbbr = `${pName.slice(0, 3)}.`
  const nDays = new Date(+ym.slice(0, 4), +ym.slice(5), 0).getDate()
  const daysLeft = nDays - day + 1

  // arco: a meta do mês; sem meta, compara com o mês passado inteiro
  const goal = goals.find(g => g.month === ym)
  const ref = Number(goal?.diamonds) || sumOf(pAll, 'diamonds')
  const frac = ref ? gems / ref : 0
  const exp = goal ? day / nDays : null

  // "O mês até agora": uma frase com o ritmo
  const sameGems = sumOf(pSame, 'diamonds')
  const vsP = sameGems ? (gems - sameGems) / sameGems * 100 : null
  const perDay = gems / day
  const left = goal ? goal.diamonds - gems : 0
  let lead
  if (!ml.length) lead = `Nenhuma live registrada em ${esc(mName)} ainda.`
  else {
    lead = vsP != null ? `Você está <em>${int(Math.round(Math.abs(vsP)))}% ${vsP >= 0 ? 'acima' : 'abaixo'}</em> de ${esc(pName)}. ` : ''
    const close = `${esc(mName)} fecha com <b>${esc(mil1(perDay * nDays))}</b>`
    if (goal && left <= 0) lead += `Meta batida: <b>+${esc(int(-left))}</b> além dos ${esc(goalLabel(goal.diamonds))}.`
    else if (goal) {
      const d = Math.ceil(left / perDay)
      lead += `Faltam <b>${esc(int(left))}</b> diamantes e, no seu ritmo, ${d <= daysLeft ? `a meta chega em <b>${d} ${d === 1 ? 'dia' : 'dias'}</b>` : `${close}. Para bater a meta, são <b>${esc(mil1(left / daysLeft))} por dia</b>`}.`
    } else lead += `No seu ritmo, ${close}.`
  }

  // carreira (abre a tela Carreira)
  const lf = lifeForecast(life.diamonds, lives)
  const lifeSub = !lf.goal ? `≈ ${usd0(Math.round(life.usd))} desde nov/2023`
    : lf.left <= 0 ? `Meta de ${goalLabel(lf.goal)} batida!`
      : lf.whenLong ? `${millions(lf.goal)} em ${lf.whenLong}` : `Faltam ${mil1(lf.left)} para ${goalLabel(lf.goal)}`
  const lifePct = lf.goal ? Math.min(life.diamonds / lf.goal * 100, 100) : 0

  // dinheiro: o que dá para sacar agora e o semanal que cai na segunda (contas da aba Recompensas)
  const L = ledger(state.data)
  const cashSub = !L.snap ? '' : L.available < 9 ? 'o saque mínimo é US$ 9' : rate ? `cai ${brl0((L.available - WITHDRAW_FEE_USD) * rate)} na conta` : 'menos US$ 3 de taxa'

  // comparativos com o mês passado
  const perLive = ml.length ? sumOf(ml, 'rewards_usd') / ml.length : 0
  const pPerLive = pAll.length ? sumOf(pAll, 'rewards_usd') / pAll.length : 0
  const money = v => (rate ? brl0(v * rate) : usd(v))
  const plus = v => '+' + int(v)
  const cmp = [
    ['user', 'Seguidores', sumOf(ml, 'new_followers'), sumOf(pSame, 'new_followers'), plus, 'new_followers'],
    ['usd', 'Por live', perLive, pPerLive, money, 'rewards_usd'],
    ['eye', 'Pico médio', avgOf(ml, 'peak_viewers'), avgOf(pAll, 'peak_viewers'), v => int(Math.round(v)), 'peak_viewers'],
    ['heart', 'Curtidas', sumOf(ml, 'likes'), sumOf(pSame, 'likes'), compact, 'likes'],
  ]
  const byDate = [...ml].sort((a, b) => a.date.localeCompare(b.date))
  const tile = ([icon, label, a, b, fmt, key]) => {
    const p = b ? Math.round((a - b) / b * 100) : null, down = p < 0
    const line = sparkline(byDate.filter(l => l[key] != null).map(l => Number(l[key]) || 0), avgOf(pAll, key), down)
    return `<div class="hm-card hm-t"><div class="hm-k"><span class="hm-i">${ic(icon)}</span>${esc(label)}</div><b class="hm-v">${esc(fmt(a))}</b>
      ${pAll.length ? `<p class="hm-s">${p != null ? `<em class="${down ? 'd' : ''}">${p ? (down ? '↓ ' : '↑ ') : ''}${Math.abs(p)}%</em> ` : ''}${esc(pAbbr)} ${b ? esc(fmt(b)) : '—'}</p>` : ''}${line}</div>`
  }

  // últimas lives
  const bestId = [...ml].sort((a, b) => (b.diamonds || 0) - (a.diamonds || 0))[0]?.id
  const recent = lives.slice(0, 3)

  const tag = cap(now.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }).replace('-feira', ''))
  const pctTxt = `${int(Math.round(frac * 100))}%`, pctOf = goal ? 'da meta' : `de ${pName}`
  const prints = cls => `<button type="button" class="${cls}" data-prints aria-label="Mandar prints">${ic('cam')}${cls === 'hm-prints' ? 'Prints' : ''}<i class="due" hidden></i></button>`
  mini.innerHTML = `<div><b>${esc(int(gems))}</b>${ref ? `<span>${pctTxt} ${esc(pctOf)}</span>` : ''}</div>${prints('hm-mp')}`
  view.innerHTML = `
    <div class="lx hm">
      <section class="hm-hero">
        <div class="hm-sky" aria-hidden="true"><i></i><i></i><i></i></div>
        <div class="hm-in">
          <div class="hm-bar"><p><small>${esc(tag)}</small>${greet()}, <b>Galli</b></p>${prints('hm-prints')}</div>
          <div class="hm-arc">${goalArc(frac, exp, ref > 0)}
            <div class="hm-num"><small>diamantes em ${esc(mName)}</small><b class="lx-n">${esc(int(gems))}</b>${ref ? `<span class="lx-pct"><i>${pctTxt}</i>${esc(pctOf)}</span>` : ''}</div>
          </div>
          <div class="hm-under"><span>${goal ? '<i></i>esperado para hoje' : ''}</span><button type="button" class="hm-goal" data-goal aria-label="${goal ? 'Editar a meta do mês' : 'Definir a meta do mês'}">${goal ? esc(goalLabel(goal.diamonds)) : 'Definir meta'}${ic('pen')}</button></div>
          <div class="hm-glass">
            <div><small>${ic('usd')}saldo do mês</small><b>${esc(rate ? brl0(net * rate) : usd(net))}</b></div>
            <div><small>${ic('live')}lives</small><b>${ml.length}</b></div>
            <div><small>${ic('clock')}ao vivo</small><b>${esc(hours(mins))}</b></div>
          </div>
        </div>
      </section>

      <section class="lx-sheet hm-sheet">
        <p class="hm-lead">${lead}</p>
        <div class="hm-grid">
          <div class="hm-card hm-wide hm-cash">
            <div class="hm-k"><span class="hm-i">${ic('gem')}</span>Disponível para sacar${L.snap ? `<small>print de ${esc(shortDate(L.snap.taken_at))}</small>` : ''}</div>
            ${L.snap ? `<div><b class="hm-v">${esc(usd(L.available))}</b><p class="hm-s">${esc(cashSub)}</p></div><button type="button" class="hm-go" data-withdraw>Sacar</button>`
              : `<p class="hm-s">Mande o print de Upcoming rewards para o app saber o seu saldo.</p><button type="button" class="hm-go" data-prints>Mandar</button>`}
          </div>
          <div class="hm-card hm-p"><div class="hm-k"><span class="hm-i">${ic('cal')}</span>Semanal</div><b class="hm-v">${L.upcoming?.usd ? esc(usd(L.upcoming.usd)) : '—'}</b><p class="hm-s">${L.snap ? 'cai na segunda, 1h' : 'aparece com o print'}</p></div>
          <div class="hm-card hm-p"><div class="hm-k"><span class="hm-i">${ic('usd')}</span>Dólar</div><b class="hm-v">${rate ? `R$ ${esc(dec(rate, 2))}` : '—'}</b><p class="hm-s">${commercial ? `comercial a R$ ${esc(dec(commercial, 2))}` : 'comercial: sem conexão'}</p></div>
          <button type="button" class="hm-car hm-wide" data-career aria-label="Abrir sua carreira">
            <span><span class="hm-k"><span class="hm-i">${ic('trophy')}</span>Sua carreira</span><b class="hm-v">${esc(int(life.diamonds))}</b><span class="hm-s">${esc(lifeSub)}</span></span>
            ${lf.goal ? `<svg class="hm-ring" viewBox="0 0 74 74" aria-hidden="true"><circle cx="37" cy="37" r="31"/><circle class="fg" cx="37" cy="37" r="31" pathLength="100" stroke-dasharray="${lifePct.toFixed(1)} 100" transform="rotate(-90 37 37)"/><text x="37" y="42.5" text-anchor="middle">${int(Math.floor(lifePct))}%</text></svg>` : ic('chev')}
          </button>
        </div>
        ${ml.length ? `<div class="hm-h"><h3>${pAll.length ? `Comparado a ${esc(pName)}` : `${esc(cap(mName))} até agora`}</h3>${pAll.length ? `<span>até dia ${day}</span>` : ''}</div>
        <div class="hm-grid">${cmp.map(tile).join('')}</div>` : ''}
        <div class="hm-h"><h3>Últimas lives</h3><button type="button" data-go-lives>Ver todas</button></div>
        ${lives.length ? recent.map(l => liveCard(l, bestId)).join('') : empty('Nenhuma live registrada.', 'lives')}
        <button id="logout" class="btn ghost hm-out">Sair</button>
      </section>
    </div>`
  bindList(view)
  if (animate) reveal(view)
  pinHero()
  lxAnim(view, frac, gems, animate)
  updateDue()
  document.querySelectorAll('#view [data-prints], .hm-mini [data-prints]').forEach(b => b.addEventListener('click', openPrints))
  view.querySelector('[data-withdraw]')?.addEventListener('click', () => { state.rtab = 'saldo'; state.toWithdraw = true; go('rewards') })
  view.querySelectorAll('[data-goal]').forEach(b => b.addEventListener('click', () => openGoal(ym)))
  view.querySelector('[data-career]').addEventListener('click', () => go('career'))
  if (goal && gems >= goal.diamonds) {
    setTimeout(() => celebrate(goal.diamonds, ym), animate ? 1700 : 0)
    view.querySelector('.lx-pct')?.addEventListener('click', () => celebrate(goal.diamonds, ym, true))
  }
  view.querySelector('[data-go-lives]').addEventListener('click', () => go('lives'))
  document.getElementById('logout').addEventListener('click', () => sb.auth.signOut())
}

// o arco sobe do zero até onde você está, com o ponto acompanhando e o número e a % contando junto
function lxAnim(root, frac, total, animate) {
  if (!animate || still() || !total) return
  const arc = root.querySelector('.hm-msk'), dot = root.querySelector('.hm-dot'), ticks = root.querySelectorAll('.hm-ticks line'), num = root.querySelector('.lx-n'), pct = root.querySelector('.lx-pct i')
  const target = Math.min(frac, 1), t0 = performance.now(), dur = 1700
  const ease = t => 1 - (1 - t) ** 4
  const step = t => {
    const k = Math.min(Math.max(t - t0, 0) / dur, 1), e = ease(k), f = target * e
    arc.setAttribute('stroke-dasharray', arcDash(f))
    dot.setAttribute('transform', `translate(${arcPt(f).join(' ')})`)
    ticks.forEach((x, i) => x.classList.toggle('on', f > 0 && i / 62 <= f))
    num.textContent = int(Math.round(total * e))
    if (pct) pct.textContent = `${int(Math.round(frac * 100 * e))}%`
    if (k < 1) requestAnimationFrame(step)
  }
  step(t0)
  requestAnimationFrame(step)
}

// ---------- Carreira (abre pelo Início) ----------

// a trilha de luz: sobe em degraus e engrossa de nov/2023 (0) até a meta (1), num quadro de 346 × 186
const hyX = f => 18 + f * 306, hyY = f => 140 - f * 98 + 8 * Math.sin(f * 11)
const hyBand = (a, b, grow) => {
  const up = [], dn = []
  for (let k = 0; k <= 60; k++) { const f = a + (b - a) * k / 60, w = (2.4 + f * 6.6) * grow, x = hyX(f).toFixed(1); up.push(`${x},${(hyY(f) - w).toFixed(1)}`); dn.unshift(`${x},${(hyY(f) + w).toFixed(1)}`) }
  return `M${up.join('L')}L${dn.join('L')}z`
}
function careerTrail(f, stops) {
  const mid = (a, b) => 'M' + Array.from({ length: 61 }, (_, k) => { const q = a + (b - a) * k / 60; return `${hyX(q).toFixed(1)},${hyY(q).toFixed(1)}` }).join('L')
  return `<svg viewBox="0 0 346 186" aria-hidden="true"><defs>
      <linearGradient id="hyL" gradientUnits="userSpaceOnUse" x1="18" x2="${hyX(Math.max(f, .05)).toFixed(0)}"><stop stop-color="#3fae7c"/><stop offset=".6" stop-color="#a5e07c"/><stop offset="1" stop-color="#e6ffce"/></linearGradient>
      <linearGradient id="hyA" x2="0" y2="1"><stop stop-color="#c6f59a" stop-opacity=".3"/><stop offset="1" stop-color="#c6f59a" stop-opacity="0"/></linearGradient>
      <radialGradient id="hyG"><stop stop-color="#e4ffc6" stop-opacity=".8"/><stop offset="1" stop-color="#c6f59a" stop-opacity="0"/></radialGradient>
      <clipPath id="hyC"><rect class="hy-clip" x="-10" y="-40" width="${(hyX(f) + 10).toFixed(1)}" height="260"/></clipPath></defs>
    ${stops.map(q => `<line class="g ${q <= f ? 'ok' : ''}" x1="${hyX(q).toFixed(1)}" x2="${hyX(q).toFixed(1)}" y1="${(hyY(q) + 40).toFixed(1)}" y2="184"/>`).join('')}
    <path d="${hyBand(0, 1, 1)}" fill="#04281e" fill-opacity=".5" stroke="#04281e" stroke-opacity=".5" stroke-width="3" stroke-linejoin="round"/>
    ${f > 0 ? `<g clip-path="url(#hyC)"><path d="${mid(0, f)}L${hyX(f).toFixed(1)},184L18,184z" fill="url(#hyA)"/><path d="${hyBand(0, f, 3)}" fill="#c6f59a" opacity=".08"/><path d="${hyBand(0, f, 1.9)}" fill="#c6f59a" opacity=".15"/><path d="${hyBand(0, f, 1)}" fill="url(#hyL)"/>
      <path class="hy-run" d="${mid(0, f)}" pathLength="100" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-dasharray="6 200"/></g>
    <g class="hy-dot" transform="translate(${hyX(f).toFixed(1)} ${hyY(f).toFixed(1)})"><circle r="32" fill="url(#hyG)"/><circle class="hy-halo" r="19" fill="#d6ffaa" opacity=".45"/><circle r="10" fill="#fff"/><circle r="4.5" fill="#0f7558"/></g>` : ''}</svg>`
}

// a trilha acende do começo até hoje, com o total contando junto
function trailAnim(root, f, total) {
  const clip = root.querySelector('.hy-clip'), dot = root.querySelector('.hy-dot'), num = root.querySelector('.hl-num b'), run = ++state.hyRun
  if (!clip || !dot) return
  const t0 = performance.now(), dur = 1900
  const step = t => {
    const k = Math.min(Math.max(t - t0, 0) / dur, 1), e = 1 - (1 - k) ** 4, q = f * e
    clip.setAttribute('width', (hyX(q) + 10).toFixed(1)); dot.setAttribute('transform', `translate(${hyX(q).toFixed(1)} ${hyY(q).toFixed(1)})`)
    if (state.hyRun === run && num.isConnected) num.textContent = int(Math.round(total * e))   // tocar num marco para a contagem
    if (k < 1) requestAnimationFrame(step)
  }
  step(t0)
  requestAnimationFrame(step)
}

function renderCareer(animate) {
  const view = document.getElementById('view')
  const { lives, withdrawals } = state.data
  const life = lifetime(lives), total = life.diamonds
  const lf = lifeForecast(total, lives)
  const rate = payoutRate(withdrawals, state.rate?.commercial)?.rate
  const end = lf.goal || 1e8   // sem meta, a trilha vai até 100M
  const f = Math.min(total / end, 1), pctOf = Math.floor(total / end * 100)
  const cur = today().slice(0, 7), [cy, cm] = cur.split('-').map(Number)
  const nMonths = (cy - 2023) * 12 + (cm - 11) + 1   // desde nov/2023, contando o mês atual
  const lifeAvg = total / nMonths
  const long = d => d.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })
  const nm = n => `${n} ${n === 1 ? 'mês' : 'meses'}`
  const span = n => (n < 24 ? nm(n) : `${Math.floor(n / 12)} anos${n % 12 ? ` e ${nm(n % 12)}` : ''}`)
  const lastN = lf.nAvg === 1 ? 'no último mês' : `nos últimos ${lf.nAvg} meses`

  // paradas da trilha: tocar numa mostra ela no número grande; tocar de novo volta para o total
  const stops = [.1, .25, .5, .75, 1].map(k => k * end)
  const bigTotal = `<small>diamantes desde novembro de 2023</small><b>${esc(int(total))}</b><span class="lx-pct">${lf.goal ? `<i>${int(pctOf)}%</i>da meta de ${esc(goalLabel(end))}` : `<i>≈ ${esc(usdK(life.usd))}</i>em recompensas`}</span>`
  const bigStop = v => {
    if (v <= total) return `<small>marco de ${esc(millions(v))}</small><b>${esc(goalLabel(v))}</b><span class="lx-pct"><i>já passou</i>${esc(mil1(total - v))} atrás</span>`
    const n = lf.avg ? Math.ceil((v - total) / lf.avg) : 0
    return `<small>faltam para ${esc(millions(v))}</small><b>${esc(int(v - total))}</b><span class="lx-pct">${n ? `<i>${esc(shortMonthYear(lf.at(n)))}</i>no seu ritmo` : 'sem ritmo calculado ainda'}</span>`
  }

  const diff = lf.avg ? Math.round((lf.avg - lifeAvg) / lifeAvg * 100) : 0
  const way = !lf.goal ? `Você já juntou <em>${esc(millions(Math.floor(total / 1e5) * 1e5))}</em> de diamantes em ${nm(nMonths)}.`
    : lf.left <= 0 ? `Você passou dos <em>${esc(millions(lf.goal))}</em> de diamantes!`
      : `Você já fez <em>${pctOf}%</em> do caminho até os ${esc(millions(lf.goal))}.`
  const lead = way + (lf.avg && diff ? ` ${esc(cap(lastN))}, o ritmo ficou <b>${Math.abs(diff)}% ${diff > 0 ? 'acima' : 'abaixo'}</b> da sua média.` : '')

  // a chegada, com o "e se eu fizesse X por mês"
  const base = lf.avg || lifeAvg, step = 5e4, max = Math.max(Math.ceil(base * 2 / 5e5) * 5e5, 1e6)
  const arrive = !lf.goal || lf.left <= 0 ? `<div class="hm-car hy-car">
      <span class="hl-bh"><span class="hm-i">${ic('trophy')}</span>${lf.goal ? 'Meta batida' : 'Aonde você quer chegar?'}</span>
      <b class="hm-v">${lf.goal ? esc(millions(lf.goal)) : 'Escolha uma meta'}</b><p>${lf.goal ? `Você já está <b>${esc(mil1(-lf.left))}</b> além dela. Hora de escolher a próxima.` : 'O app calcula quando você chega nela, no seu ritmo.'}</p>
      <button type="button" class="hw-rep" data-lgoal>${ic('target')}${lf.goal ? 'Escolher a próxima meta' : 'Definir meta'}</button></div>`
    : `<div class="hm-car hy-car">
      <span class="hl-bh"><span class="hm-i">${ic('target')}</span>Chegada aos ${esc(millions(lf.goal))}</span>
      <b class="hm-v" data-when aria-live="polite"></b><p data-how></p>
      <div class="hy-if"><div><span>e se você fizer por mês</span><b data-pace></b></div>
        <input type="range" min="${step * 4}" max="${max}" step="${step}" value="${Math.round(base / step) * step}" aria-label="Diamantes por mês"></div>
      <button type="button" data-reset hidden>Voltar ao meu ritmo</button></div>`

  // próximos marcos: até 4 paradas redondas entre hoje e a meta
  const left = end - total, gap = [1e6, 2.5e6, 5e6, 1e7, 2.5e7, 5e7, 1e8, 2.5e8].find(x => left / x <= 4) || 5e8
  const next = []
  if (left > 0) { for (let v = (Math.floor(total / gap) + 1) * gap; v < end; v += gap) next.push(v); next.push(end) }
  const from = Math.max((Math.floor(total / gap)) * gap, 0), past = [1e6, 1e7, 2.5e7, 5e7, 7.5e7, 1e8, 1.5e8, 2e8, 3e8, 5e8].filter(v => v <= total)
  const miles = `<div class="hs-b">${hsH(next.length ? 'Próximos marcos' : 'Marcos', next.length && lf.avg ? 'no seu ritmo' : '')}<div class="hm-card hy-ms">
    <div class="hy-m done"><i>${CHECK}</i><span><b>${esc(goalLabel(past.at(-1)))}</b><small>também ${esc(past.slice(0, -1).map(goalLabel).join(', '))}</small></span><em>já passou</em></div>
    ${next.map((v, k) => { const n = lf.avg ? Math.ceil((v - total) / lf.avg) : 0
      return `<div class="hy-m ${k ? '' : 'hy-nx'}"><i></i><span><b>${esc(goalLabel(v))}</b><small>faltam ${esc(mil1(v - total))}</small></span><em>${n ? esc(shortMonthYear(lf.at(n))) : ''}</em>${k ? '' : `<div class="hw-pr"><i style="width:${((total - from) / (v - from) * 100).toFixed(1)}%"></i></div>`}</div>` }).join('')}
  </div></div>`

  const mx = Math.max(lf.avg, lifeAvg)
  const pace = `<div class="hs-b">${hsH('Seu ritmo', 'por mês')}<div class="hm-card hy-rt">
    ${lf.avg ? `<div class="hy-r on" style="margin-top:0"><div><span>${esc(lastN)}</span><b>${esc(mil1(lf.avg))}</b></div><u><i style="width:${(lf.avg / mx * 100).toFixed(1)}%"></i></u></div>` : ''}
    <div class="hy-r" ${lf.avg ? '' : 'style="margin-top:0"'}><div><span>na carreira toda, ${nm(nMonths)}</span><b>${esc(mil1(lifeAvg))}</b></div><u><i style="width:${(lifeAvg / mx * 100).toFixed(1)}%"></i></u></div>
  </div></div>`

  // mês a mês: os últimos 6 meses com dados (lives registradas ou resumo do TikTok)
  const months = []
  for (let k = 0, m = cur; k < 6; k++, m = prevYm(m)) { const s = monthStats(lives, m); if (s.gems) months.unshift([m, s]) }
  const bestM = months.filter(([m]) => m < cur).sort((a, b) => b[1].gems - a[1].gems)[0]?.[0]
  const items = months.map(([m, s], k) => {
    const b = months[k - 1], p = b && b[0] === prevYm(m) && m !== cur ? Math.round((s.gems - b[1].gems) / b[1].gems * 100) : null
    return { v: s.gems, name: `${cap(monthWord(m))} de ${m.slice(0, 4)}`, note: m === cur ? 'em andamento' : m === bestM && months.length > 2 ? 'melhor mês' : '', tick: monShort(new Date(`${m}-15T12:00`)),
      sub: p == null ? '' : p ? `<em class="${p < 0 ? 'd' : ''}">${p > 0 ? '↑' : '↓'} ${Math.abs(p)}%</em> do mês anterior` : 'igual ao mês anterior',
      kv: [['lives', s.ls.length ? int(s.ls.length) : '—'], ['por hora', s.perHour ? mil1(s.perHour) : '—'], ['ganho', s.usd ? usdK(s.usd) : '—']] }
  })
  const monthsHtml = items.length >= 2 ? `<div class="hs-b">${hsH('Mês a mês', 'toque numa barra')}${hsBars(items, items.length - 1)}</div>` : ''

  // melhores meses entre os que têm dados
  const all = new Set([...lives.map(l => l.date?.slice(0, 7)), ...(state.data.summaries || []).map(s => s.month)].filter(m => m && m < cur))
  const ranked = [...all].map(m => [m, monthGems(lives, m), lives.filter(l => l.date?.startsWith(m)).length]).filter(([, v]) => v).sort((a, b) => b[1] - a[1]).slice(0, 3)
  const bestHtml = ranked.length >= 2 ? `<div class="hs-b">${hsH('Melhores meses', 'registrados no app')}<div class="hm-card hy-rk">${ranked.map(([m, v, n], i) =>
    `<div><i>${i + 1}</i><span><b>${esc(cap(monthWord(m)))}</b><small>${m.slice(0, 4)}, ${n ? `${n} ${n === 1 ? 'live' : 'lives'}` : 'resumo do TikTok'}</small></span><b>${esc(mil1(v))}</b></div>`).join('')}</div></div>` : ''

  const reais = life.usd * (rate || 0)
  view.innerHTML = `
    <div class="lx hm hl hs hw hy">
      <section class="hm-hero">
        <div class="hm-sky" aria-hidden="true"><i></i><i></i><i></i></div>
        <div class="hm-in">
          <div class="hm-bar"><p>Carreira</p><button type="button" class="hm-prints" data-back aria-label="Voltar para o Início">${ic('back')}Início</button></div>
          <div class="hl-num" aria-live="polite">${bigTotal}</div>
          <div class="hy-tr">${careerTrail(f, stops.map(v => v / end))}${stops.map(v => `<button type="button" class="hy-st ${v <= total ? 'ok' : ''} ${v === end ? 'end' : ''}" data-ms="${v}" aria-pressed="false" aria-label="Marco de ${esc(millions(v))}" style="left:${(hyX(v / end) / 3.46).toFixed(2)}%;top:${(hyY(v / end) / 1.86).toFixed(2)}%"><i></i><b>${esc(goalLabel(v))}</b></button>`).join('')}</div>
          <div class="hy-go"><span>${!lf.goal ? 'Aonde você quer chegar?' : lf.left > 0 ? `Faltam <b>${esc(mil1(lf.left))}</b>` : '<b>Meta batida!</b>'}</span><button type="button" class="hm-goal" data-lgoal aria-label="${lf.goal ? 'Editar a meta da carreira' : 'Definir a meta da carreira'}">${lf.goal ? `Meta ${esc(goalLabel(lf.goal))}` : 'Definir meta'}${ic('pen')}</button></div>
          <div class="hm-glass">
            <div><small>${ic('cal')}meses</small><b>${nMonths}</b></div>
            <div><small>${ic('usd')}em dólar</small><b>${esc(life.usd >= 1e6 ? `US$ ${dec(life.usd / 1e6, 2)}M` : `US$ ${int(Math.round(life.usd / 1e3))}K`)}</b></div>
            <div><small>${ic('bank')}em reais</small><b>${rate ? esc(reais >= 1e6 ? `R$ ${dec(reais / 1e6, 1)}M` : brl0(reais)) : '—'}</b></div>
          </div>
        </div>
      </section>
      <section class="lx-sheet hm-sheet">
        <p class="hm-lead">${lead}</p>
        ${arrive}${miles}${pace}${monthsHtml}${bestHtml}
      </section>
    </div>`
  const root = view.querySelector('.hy')
  pinHero()
  state.hyRun = (state.hyRun || 0) + 1
  if (animate) { reveal(root); if (!still()) trailAnim(root, f, total) }
  root.querySelector('[data-back]').addEventListener('click', () => go('home'))
  root.querySelectorAll('[data-lgoal]').forEach(b => b.addEventListener('click', () => openGoal('total')))
  const num = root.querySelector('.hl-num')
  const show = v => { state.hyRun++; root.querySelectorAll('[data-ms]').forEach(x => x.setAttribute('aria-pressed', +x.dataset.ms === v)); num.innerHTML = v ? bigStop(v) : bigTotal }
  root.querySelectorAll('[data-ms]').forEach(b => b.addEventListener('click', () => show(b.getAttribute('aria-pressed') === 'true' ? 0 : +b.dataset.ms)))
  num.addEventListener('click', () => show(0))
  root.querySelector('.hs-bars')?.addEventListener('click', e => {
    const b = e.target.closest('[data-bar]')
    if (!b) return
    const box = e.currentTarget
    box.querySelectorAll('[data-bar]').forEach(x => x.setAttribute('aria-pressed', x === b))
    box.querySelectorAll('.hs-d').forEach((x, k) => { x.hidden = k !== +b.dataset.bar })
  })
  const range = root.querySelector('.hy-if input')
  if (!range) return
  const n0 = Math.ceil(lf.left / base), q = s => root.querySelector(s), start = range.value
  const calc = own => {
    const v = own ? base : +range.value, n = Math.ceil(lf.left / v), d = n0 - n
    range.style.setProperty('--f', `${(range.value - range.min) / (range.max - range.min) * 100}%`)
    q('[data-when]').textContent = cap(long(lf.at(n)))
    q('[data-pace]').textContent = mil1(v)
    q('[data-how]').innerHTML = own ? `em <b>${span(n)}</b>, no ritmo ${lf.avg ? (lf.nAvg === 1 ? 'do último mês' : `dos últimos ${lf.nAvg} meses`) : 'médio da carreira'}` : `<b>${d ? `${span(Math.abs(d))} ${d > 0 ? 'antes' : 'depois'}` : 'no mesmo mês'}</b>, com ${esc(mil1(v / 30))} por dia`
    q('[data-reset]').hidden = own
  }
  range.addEventListener('input', () => calc(false))
  q('[data-reset]').addEventListener('click', () => { range.value = start; calc(true) })
  calc(true)
}

// Meta de diamantes do mês (ou do acumulado, com ym = 'total'): definir, mudar e ver as dos meses anteriores
function openGoal(ym) {
  const goals = state.data.goals || []
  const cur = goals.find(g => g.month === ym)
  const done = m => sumOf(state.data.lives.filter(l => l.date?.startsWith(m)), 'diamonds')
  const total = ym === 'total'
  const past = total ? [] : goals.filter(g => g.month !== ym && g.month !== 'total').slice(0, 6)
  sheet.innerHTML = `
    <form method="dialog" class="sheet-body">
      <div class="sheet-head"><button type="button" class="link" data-close>Cancelar</button><strong>${total ? 'Meta do acumulado' : `Meta de ${esc(monthWord(ym))}`}</strong><button type="submit" class="link strong">Salvar</button></div>
      <div class="fields"><label class="field" for="goal-v"><span>${total ? 'Diamantes no total' : 'Diamantes no mês'}</span><input id="goal-v" name="v" type="text" inputmode="numeric" placeholder="${total ? '100.000.000' : '2.500.000'}" value="${cur ? esc(int(cur.diamonds)) : ''}" required></label></div>
      ${past.length ? `<div class="card"><h3>Metas anteriores</h3>${past.map(g => { const d = done(g.month); return `<div class="row"><span>${esc(cap(monthWord(g.month)))} ${g.month.slice(0, 4)}</span><b class="${d >= g.diamonds ? 'up' : 'down'}">${esc(compact(d))} de ${esc(compact(g.diamonds))}</b></div>` }).join('')}</div>` : ''}
      ${cur ? '<button type="button" class="btn danger" data-delete>Tirar a meta</button>' : ''}
    </form>`
  const form = sheet.querySelector('form')
  sheet.querySelector('[data-close]').addEventListener('click', () => closeSheet())
  sheet.querySelector('[data-delete]')?.addEventListener('click', async () => {
    const { error } = await sb.from('goals').delete().eq('month', ym)
    if (error) return toast('Erro ao tirar: ' + error.message)
    closeSheet(); toast('Meta removida'); reload()
  })
  form.addEventListener('submit', async ev => {
    ev.preventDefault()
    const diamonds = parseInt(form.v.value.replace(/\D/g, ''), 10)
    if (!(diamonds > 0)) return toast('Coloque quantos diamantes')
    const save = form.querySelector('[type=submit]')
    if (save.disabled) return
    save.disabled = true
    const { error } = await sb.from('goals').upsert({ month: ym, diamonds }, { onConflict: 'user_id,month' })
    if (error) { save.disabled = false; return toast(/goals/.test(error.message) ? 'Falta criar a tabela de metas no Supabase (migração 004).' : 'Erro ao salvar: ' + error.message) }
    closeSheet(650); toast('Meta salva'); reload()
  })
  sheet.showModal()
  document.activeElement?.blur()
}

const compactUsd = v => (v >= 1000 && v % 1000 === 0 ? `US$ ${int(v / 1000)}K` : usd0(v))

const brlRate = r => 'R$ ' + new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 4, maximumFractionDigits: 4 }).format(r)

async function freshRate() {
  if (state.rate && Date.now() - (state.rateFetched || 0) < 30 * 60e3) return
  await loadRate()
  state.rateFetched = Date.now()
}

// ---------- Animação ao rolar ----------

const revealer = new IntersectionObserver(entries => {
  // os que entram juntos na tela aparecem em cascata, de cima pra baixo
  let k = 0
  for (const e of entries.sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)) {
    if (!e.isIntersecting) continue
    e.target.style.transitionDelay = `${Math.min(k++, 6) * 70}ms`
    e.target.classList.add('in')
    revealer.unobserve(e.target)
  }
}, { rootMargin: '0px 0px -8% 0px' })

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches

// contador subindo do zero até o valor (só na primeira vez que a tela aparece)
function countUp(el) {
  const txt = el.textContent, target = Number(txt.replace(/\D/g, ''))
  if (!target || still() || /,\d{2}$/.test(txt)) return
  const pre = txt.match(/^\D*/)[0], t0 = performance.now(), dur = 900
  const step = t => {
    const p = Math.min((t - t0) / dur, 1)
    el.textContent = p < 1 ? pre + int(Math.round(target * (1 - (1 - p) ** 3))) : txt
    if (p < 1) requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
}

// meta batida: chuva de diamantes com o fundo desfocado (uma vez por mês)
function celebrate(goal, ym, again = false) {
  const key = `goal-party-${ym}`
  if (!again) try { if (localStorage.getItem(key)) return; localStorage.setItem(key, '1') } catch {}
  if (document.querySelector('.toastx')) return
  if (still()) return toast('Meta batida! 💎')
  const bl = document.createElement('div'); bl.className = 'blurbg'
  const box = document.createElement('div'); box.className = 'party'
  // primeiro uma explosão saindo do meio, depois a chuva
  const burst = Array.from({ length: 16 }, (_, i) => {
    const a = i / 16 * Math.PI * 2, r = 130 + Math.random() * 90, sz = 16 + Math.random() * 16
    return `<svg class="burst" viewBox="0 0 24 24" style="width:${sz}px;height:${sz}px;--bx:${Math.cos(a) * r}px;--by:${Math.sin(a) * r}px;--r:${(Math.random() - 0.5) * 540}deg">${IC.gem}</svg>`
  }).join('')
  box.innerHTML = burst + Array.from({ length: 34 }, () => {
    const sz = 14 + Math.random() * 22
    return `<svg viewBox="0 0 24 24" style="left:${Math.random() * 100}%;width:${sz}px;height:${sz}px;--dx:${(Math.random() - 0.5) * 120}px;--r:${(Math.random() - 0.5) * 720}deg;animation-duration:${2.2 + Math.random() * 1.8}s;animation-delay:${0.35 + Math.random() * 1.2}s">${IC.gem}</svg>`
  }).join('')
  const t = document.createElement('div'); t.className = 'toastx'
  t.innerHTML = `<i class="tg">${IC.trophy ? `<svg viewBox="0 0 24 24">${IC.trophy}</svg>` : ''}</i><b>Meta batida!</b><span>${esc(int(goal))} diamantes em ${esc(monthWord(ym))}</span><small>toque pra fechar</small>`
  document.body.append(bl, box, t)
  let done = false
  const close = () => {
    if (done) return; done = true
    t.classList.add('bye'); bl.classList.add('off'); box.classList.add('off')
    setTimeout(() => { bl.remove(); box.remove(); t.remove() }, 450)
  }
  bl.addEventListener('click', close); t.addEventListener('click', close)
  setTimeout(close, 4500)
}

// cartões aparecem ao rolar, em cascata; as linhas de dentro entram uma por uma e os gráficos só se formam quando aparecem
const REVEAL = '.hm-lead, .hl-seg, .hs-b > .st-stale, .hs-b > .ld-note, .hm-card, .hm-car, .hm-h, .st-stale, .feature, .life, .fxp, .sec, .month, .seg, .best, .chartcard, .card, .form, .proj, .ret, .rec, .quad, .empty, .vd-today, .nx-card, .lx-h, .nx-h, .ld-note, .nb-leg, .ls-c3, .lx-lead, .st-empty'
function reveal(root) {
  root.querySelectorAll('[data-count]').forEach(countUp)
  root.querySelectorAll('.lv .crown, .rec.new .rt svg').forEach(x => x.classList.add('wiggle'))
  root.querySelectorAll(REVEAL).forEach(el => {
    if (el.parentElement.closest('.reveal')) return   // já entra junto com o cartão de fora
    el.querySelectorAll('.nx-row, .cx-yr, .st-c, .rk, .ls-cr').forEach((r, k) => r.style.setProperty('--r', k))
    if (el.matches('.hl-cmp')) [...el.children].forEach((r, k) => r.style.setProperty('--r', k))
    el.classList.add('reveal')
    revealer.observe(el)
  })
}
// rolada rápida: o que ficou acima da tela sem ter aparecido aparece na hora (para não ficar escondido ao voltar)
{
  let tick = false
  addEventListener('scroll', () => {
    if (tick) return
    tick = true
    requestAnimationFrame(() => {
      tick = false
      document.querySelectorAll('.reveal:not(.in)').forEach(el => { if (el.getBoundingClientRect().bottom < 0) { el.classList.add('in'); revealer.unobserve(el) } })
    })
  }, { passive: true })
}

const empty = (msg, name) => `<div class="empty"><p class="muted">${esc(msg)}</p><button class="btn" data-new="${name}">Adicionar</button></div>`

function list(name, rows) {
  const e = ENTITIES[name]
  return `<ul class="list">${rows.map(r => {
    const it = e.item(r)
    return `<li><button data-edit="${name}" data-id="${r.id}">
      <div class="txt"><strong>${esc(it.title)}</strong>${it.meta ? `<span>${esc(it.meta)}</span>` : ''}</div>
      ${it.value ? `<em class="${it.tone || ''}">${esc(it.value)}</em>` : ''}
      ${it.tag ? `<i class="tag ${esc(it.tag)}">${esc((LIVE_STATUS[it.tag] || VIDEO_STATUS[it.tag]))}</i>` : ''}
    </button></li>`
  }).join('')}</ul>`
}

function bindList(root) {
  root.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => {
    const row = state.data[b.dataset.edit].find(r => r.id === b.dataset.id)
    openForm(b.dataset.edit, row)
  }))
  root.querySelectorAll('[data-new]').forEach(b => b.addEventListener('click', () => openForm(b.dataset.new)))
}

// ---------- Listas ----------

async function renderList(name) {
  const view = document.getElementById('view')
  if (!state.data[name]) view.innerHTML = '<p class="muted center">Carregando…</p>'
  else paint(name)
  await load(name)
  if (state.tab === name) paint(name)
}

function paint(name) {
  const view = document.getElementById('view')
  const rows = state.data[name] || []
  view.innerHTML = rows.length ? list(name, rows) : empty(`Nada por aqui ainda.`, name)
  bindList(view)
  reveal(view)
}

// ---------- Formulário ----------

function input(f, v) {
  const id = `f-${f.key}`
  const req = f.required ? 'required' : ''
  let el
  if (f.type === 'textarea') el = `<textarea id="${id}" name="${f.key}" rows="${f.rows || 3}" ${req}>${esc(v)}</textarea>`
  else if (f.type === 'select') el = `<select id="${id}" name="${f.key}">${Object.entries(f.options).map(([k, l]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`
  else if (f.type === 'int') el = `<input id="${id}" name="${f.key}" type="number" inputmode="numeric" step="1" min="0" value="${esc(v)}" ${req}>`
  else if (f.type === 'money') el = `<input id="${id}" name="${f.key}" type="text" inputmode="decimal" placeholder="0,00" value="${v != null && v !== '' ? esc(String(v).replace('.', ',')) : ''}" ${req}>`
  else if (f.type === 'date') el = `<input id="${id}" name="${f.key}" type="date" value="${esc(v)}" ${req}>`
  else if (f.type === 'datetime') el = `<input id="${id}" name="${f.key}" type="datetime-local" value="${v ? esc(toLocalInput(v)) : ''}" ${req}>`
  else el = `<input id="${id}" name="${f.key}" type="text" value="${esc(v)}" ${f.upper ? 'autocapitalize="characters" class="upper"' : ''} ${req}>`
  return `<label class="field ${f.half ? 'half' : ''}" for="${id}"><span>${esc(f.label)}</span>${el}</label>`
}

function parse(f, raw) {
  const s = String(raw ?? '').trim()
  if (s === '') return null
  if (f.upper) return s.toLocaleUpperCase('pt-BR')
  if (f.type === 'int') return parseInt(s, 10)
  if (f.type === 'money') {
    // "1.500,50" e "1500.50" viram 1500.5
    const thousands = !s.includes(',') && /^\d{1,3}(\.\d{3})+$/.test(s)   // "1.500" = mil e quinhentos
    const n = Number(s.includes(',') || thousands ? s.replace(/\./g, '').replace(',', '.') : s)
    if (Number.isNaN(n)) throw new Error(`Valor inválido em "${f.label}"`)
    return n
  }
  if (f.type === 'datetime') return new Date(s).toISOString()
  return s
}

function openForm(name, row, prefill) {
  const e = ENTITIES[name]
  const editing = !!row
  sheet.innerHTML = `
    <form method="dialog" class="sheet-body">
      <div class="sheet-head">
        <button type="button" class="link" data-close>Cancelar</button>
        <strong>${editing ? 'Editar' : 'Nova'} ${esc(e.single)}</strong>
        <button type="submit" class="link strong">Salvar</button>
      </div>
      ${e.importer ? `
      <div class="importer">
        <label class="btn primary file-btn" for="import-files">Escolher prints</label>
        <input id="import-files" type="file" accept="image/*" multiple hidden>
        <p class="muted">Selecione os 3 prints da live (Viewership, Engagement e Rewards) de uma vez.</p>
        <details>
          <summary>Colar texto em vez disso</summary>
          <button type="button" class="btn" data-paste>Colar dados do print</button>
          <textarea id="import-text" rows="3" placeholder="Ou cole o texto aqui…" aria-label="Texto do print"></textarea>
        </details>
        <span id="import-status" class="muted" role="status"></span>
        <details class="raw-box" hidden><summary>Ver texto lido</summary><pre id="import-raw"></pre></details>
      </div>` : ''}
      <div class="fields">${e.fields.map(f => input(f, editing ? row[f.key] : f.default?.() ?? '')).join('')}</div>
      ${editing ? '<button type="button" class="btn danger" data-delete>Excluir</button>' : ''}
    </form>`
  const form = sheet.querySelector('form')
  if (e.importer) {
    const apply = bindImporter(form, e)
    if (prefill) apply(prefill)
  }
  sheet.querySelector('[data-close]').addEventListener('click', () => closeSheet())
  sheet.querySelector('[data-delete]')?.addEventListener('click', async () => {
    if (!confirm('Excluir este registro?')) return
    const { error } = await sb.from(e.table).delete().eq('id', row.id)
    if (error) return toast('Erro ao excluir: ' + error.message)
    closeSheet(); toast('Excluído'); reload()
  })
  form.addEventListener('submit', async ev => {
    ev.preventDefault()
    let values
    try {
      const fd = new FormData(form)
      values = Object.fromEntries(e.fields.map(f => [f.key, parse(f, fd.get(f.key))]))
    } catch (err) { return toast(err.message) }
    // trava o botão: dois toques rápidos em "Salvar" criavam a live duas vezes
    const save = form.querySelector('[type=submit]')
    if (save.disabled) return
    save.disabled = true
    const q = editing ? sb.from(e.table).update(values).eq('id', row.id) : sb.from(e.table).insert(values)
    const { error } = await q
    if (error) { save.disabled = false; return toast('Erro ao salvar: ' + error.message) }
    closeSheet(650); toast('Salvo'); reload()
  })
  sheet.showModal()
  // o iPhone foca o primeiro botão ao abrir (o "Cancelar") e desenha um contorno nele
  document.activeElement?.blur()
}

function bindImporter(form, e) {
  const box = form.querySelector('#import-text')
  const status = form.querySelector('#import-status')
  const filled = new Set()
  const apply = text => {
    const data = parseTikTok(text)
    let n = 0
    for (const f of e.fields) {
      if (data[f.key] == null) continue
      const el = form.elements[f.key]
      el.value = f.type === 'money' ? String(data[f.key]).replace('.', ',') : data[f.key]
      el.closest('.field').classList.add('auto')
      filled.add(f.key); n++
    }
    // Sem a recompensa no print, calcula: diamantes × US$ 0,01 × porcentagem da live (duração e seguidores)
    let calculated = false
    const rewardsEl = form.elements.rewards_usd
    if (data.rewards_usd == null && !rewardsEl.value && num(form.elements.diamonds.value)) {
      const pctLive = livePct(num(form.elements.duration_min.value), num(form.elements.new_followers.value))
      rewardsEl.value = (num(form.elements.diamonds.value) * pctLive / 10000).toFixed(2).replace('.', ',')
      rewardsEl.closest('.field').classList.add('auto', 'calc')
      calculated = true
    }
    status.textContent = n
      ? `${filled.size} campos preenchidos.${calculated ? ' Recompensa calculada pelos diamantes: confira no print.' : ''} Confira antes de salvar.`
      : 'Não encontrei dados da live nesse texto.'
  }
  form.querySelector('[data-paste]').addEventListener('click', async () => {
    try {
      const text = await navigator.clipboard.readText()
      if (text) return apply(text)
    } catch {}
    box.focus()
    status.textContent = 'Cole o texto na caixa abaixo.'
  })
  box.addEventListener('input', () => { if (box.value.trim()) { apply(box.value); box.value = '' } })
  const files = form.querySelector('#import-files')
  const pick = form.querySelector('.file-btn')
  files.addEventListener('change', async () => {
    if (!files.files.length) return
    pick.classList.add('busy')
    try {
      const text = (await readEach([...files.files], msg => { status.textContent = msg })).join('\n')
      form.querySelector('#import-raw').textContent = text
      form.querySelector('.raw-box').hidden = false
      apply(text)
    } catch (err) {
      status.textContent = err.message || 'Não consegui ler os prints. Tente colar o texto.'
    } finally {
      pick.classList.remove('busy')
      files.value = ''
    }
  })
  return apply
}

// botão vira um check desenhando (o formulário fecha logo depois)
function checkmark(btn) {
  if (!btn || still()) return
  btn.style.minWidth = btn.offsetWidth + 'px'
  btn.classList.add('saved')
  btn.innerHTML = '<svg class="ok" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>'
}

function closeSheet(delay = 0) {
  if (delay && !still()) { checkmark(sheet.querySelector('[type=submit]')); return setTimeout(() => closeSheet(), delay) }
  sheet.classList.add('closing')
  setTimeout(() => { sheet.close(); sheet.classList.remove('closing') }, still() ? 0 : 280)
}
sheet.addEventListener('click', ev => { if (ev.target === sheet) closeSheet() })
sheet.addEventListener('cancel', ev => { ev.preventDefault(); closeSheet() })

// ---------- Lives: mês a mês ----------


// Totais do mês. Num mês que já fechou e tem o resumo do TikTok (prints do mês inteiro),
// os totais vêm do resumo (as lives registradas podem não cobrir o mês todo); a lista continua sendo a das lives.
function monthStats(lives, month, livesOnly = false) {
  const ls = lives.filter(l => l.date?.startsWith(month))
  const sum = livesOnly ? null : summaryOf(month)
  // o print vai até um dia do mês: as lives feitas depois dele somam por cima
  const late = sum?.period ? ls.filter(l => l.date > sum.period[1]) : []
  const plus = k => sumOf(late, k)
  // o TikTok arredonda (3.5M pode ser 3,46M): se a diferença cabe no arredondamento, vale a soma exata das lives
  const slack = sum?.diamonds >= 1e6 ? 5e4 : sum?.diamonds >= 1e3 ? 50 : 0
  const fromSummary = !!sum?.diamonds && sum.diamonds + plus('diamonds') > sumOf(ls, 'diamonds') + slack
  const agg = fromSummary ? [sum] : ls
  const total = k => sumOf(agg, k)
  const days = new Set(ls.map(l => l.date)).size
  const extra = k => (fromSummary ? plus(k) : 0)
  const gems = total('diamonds') + extra('diamonds')
  const min = total('duration_min') + extra('duration_min')
  return { ls, agg, fromSummary, days, gems, min, usd: total('rewards_usd') + extra('rewards_usd'),
    perDay: fromSummary ? null : days ? gems / days : 0, perHour: min ? gems / (min / 60) : null, perLive: fromSummary ? null : ls.length ? gems / ls.length : 0 }
}
// Resumo do mês salvo. Trava: se os diamantes do resumo forem impossíveis perto das lives registradas
// (erro de leitura que ficou salvo, ex.: 13,9M num mês de 1,3M), o app ignora diamantes e recompensas do resumo e usa as lives
function summaryOf(month) {
  const d = (state.data.summaries || []).find(r => r.month === month)?.data
  if (!d?.diamonds) return d
  const ls = (state.data.lives || []).filter(l => l.date?.startsWith(month) && Number(l.diamonds) > 0)
  const gems = sumOf(ls, 'diamonds'), hrs = sumOf(ls.filter(l => Number(l.duration_min) > 0), 'duration_min') / 60
  const perHour = hrs ? sumOf(ls.filter(l => Number(l.duration_min) > 0), 'diamonds') / hrs : 0
  const off = d.duration_min && perHour ? d.diamonds / (d.duration_min / 60) > perHour * 3   // rende 3× mais por hora que as lives: leitura errada
    : ls.length >= 8 && d.diamonds > gems * 5
  if (!off) return d
  const { diamonds, rewards_usd, ...rest } = d
  return rest
}

const perHour = l => (l.duration_min ? (Number(l.diamonds) || 0) / (l.duration_min / 60) : 0)

const LSORT = ['data', 'diamantes', 'hora']
const dm = d => `${d.slice(8)}/${d.slice(5, 7)}`

function renderLives(animate) {
  const view = document.getElementById('view')
  const { lives } = state.data
  const months = [...new Set([today().slice(0, 7), ...lives.map(l => l.date?.slice(0, 7)).filter(Boolean)])].sort()
  if (!months.includes(state.lmonth)) state.lmonth = months.at(-1)
  const i = months.indexOf(state.lmonth)
  const ym = state.lmonth
  const s = monthStats(lives, ym)
  // mês em andamento: compara com o mês anterior só até o mesmo dia (senão 1 dia de novembro vira "↓ 98%")
  const current = ym === today().slice(0, 7)
  const sameDay = current && i > 0
  const nowDay = new Date().getDate()
  const prev = i > 0 ? (sameDay ? monthStats(lives.filter(l => +l.date?.slice(8) <= nowDay), months[i - 1], true) : monthStats(lives, months[i - 1])) : null
  const mName = monthWord(ym), pName = prev ? monthWord(months[i - 1]) : ''
  const [y, m] = ym.split('-').map(Number)
  const nDays = new Date(y, m, 0).getDate()

  // calendário: quanto mais claro, mais diamantes no dia; o melhor dia em cobre; tocar num dia mostra ele no número grande
  const byDay = Array.from({ length: nDays }, (_, d) => sumOf(s.ls.filter(l => +l.date.slice(8) === d + 1), 'diamonds'))
  const top = Math.max(...byDay, 0)
  const topDay = byDay.indexOf(top) + 1
  const rest = byDay.filter(v => v && v !== top), lo = Math.min(...rest), hi = Math.max(...rest)   // a cor vai do dia mais fraco ao segundo melhor
  const offset = new Date(y, m - 1, 1).getDay()   // semana começa no domingo
  const cal = `<div class="hl-cal">${['D', 'S', 'T', 'Q', 'Q', 'S', 'S'].map(d => `<span aria-hidden="true">${d}</span>`).join('')}${'<i class="x"></i>'.repeat(offset)}${byDay.map((v, k) => {
    const d = k + 1, now = current && d === nowDay ? ' now' : ''
    if (!v || !top) return `<i class="${current && d > nowDay ? 'fut' : ''}${now}">${d}</i>`
    const a = v === top || hi === lo ? 1 : (v - lo) / (hi - lo)
    return `<button type="button" class="${v === top ? 'max' : a > .4 ? 'hi' : ''}${now}" style="--a:${(.08 + a * .92).toFixed(2)}" data-day="${d}" aria-pressed="false" aria-label="Dia ${d}: ${esc(int(v))} diamantes">${d}</button>` }).join('')}</div>`

  const pct = (a, b) => (b ? Math.round((a - b) / b * 100) : null)
  // mês fechado com o resumo do TikTok: o que o resumo não traz (ex.: horas ao vivo) aparece como "—", e não como zero
  const has = k => !s.fromSummary || summaryOf(ym)?.[k] != null
  const usdM = has('rewards_usd') ? s.usd : null, minM = has('duration_min') ? s.min : null
  const gp = prev ? pct(s.gems, prev.gems) : null
  const pill = gp != null && s.gems ? `<i>${gp ? (gp > 0 ? '↑ ' : '↓ ') : ''}${Math.abs(gp)}%</i>de ${esc(pName)}${sameDay ? ` até dia ${nowDay}` : ''}` : ''
  const read = top ? `<span>toque em um dia</span><span><i></i>melhor dia: ${topDay}</span>` : ''

  let body
  if (!s.ls.length) body = `<p class="hm-lead">Nenhuma live registrada em ${esc(mName)}${current ? ' ainda' : ''}.</p><div class="hl-empty">${empty('Quando você mandar os prints de uma live, ela aparece aqui.', 'lives')}</div>`
  else {
    const best = [...s.ls].sort((a, b) => (b.diamonds || 0) - (a.diamonds || 0))[0]
    const rows = [
      ['gem', 'Diamantes', s.gems, prev?.gems, compact],
      ['usd', 'Recompensas', usdM, prev?.usd, usdK],
      ['cal', 'Por dia de live', s.perDay, prev?.perDay, mil1],
      ['clock', 'Por hora', s.perHour, prev?.perHour, mil1],
      ['live', 'Por live', s.perLive, prev?.perLive, mil1],
      ['clock', 'Ao vivo', minM, prev?.min, hours],
    ]
    const cmp = rows.map(([icon, label, a, b, fmt]) => {
      const p = a != null && b ? pct(a, b) : null
      return `<div><span class="hm-i">${ic(icon)}</span><span><b>${esc(label)}</b>${prev ? `<small>${esc(pName.slice(0, 3))}. ${b ? esc(fmt(b)) : '—'}</small>` : ''}</span><b>${a == null ? '—' : esc(fmt(a))}</b><em class="${p < 0 ? 'd' : p ? '' : 'z'}">${p == null ? '' : `${p ? (p > 0 ? '↑ ' : '↓ ') : ''}${Math.abs(p)}%`}</em></div>`
    }).join('')
    // semanas de segunda a domingo, da mais nova para a mais antiga
    const weeks = new Map()
    for (const l of s.ls) { const w = weekStartOf(new Date(`${l.date}T12:00`)); if (!weeks.has(w)) weeks.set(w, []); weeks.get(w).push(l) }
    const wks = [...weeks].map(([w, ls]) => {
      const a = new Date(`${w}T12:00`), b = new Date(a); b.setDate(a.getDate() + 6)
      return { w, ls, gems: sumOf(ls, 'diamonds'), label: a.getMonth() === b.getMonth() ? `${a.getDate()} a ${b.getDate()} de ${monShort(b)}` : `${a.getDate()} ${monShort(a)} a ${b.getDate()} ${monShort(b)}` }
    })
    const topW = [...wks].sort((a, b) => b.gems - a.gems)[0]
    const lead = [
      gp == null ? '' : current ? `Você está <em>${Math.abs(gp)}% ${gp >= 0 ? 'acima' : 'abaixo'}</em> de ${esc(pName)}.` : `${esc(cap(mName))} fechou <em>${Math.abs(gp)}% ${gp >= 0 ? 'acima' : 'abaixo'}</em> de ${esc(pName)}.`,
      wks.length > 1 && topW.gems ? `A melhor semana foi <b>${esc(topW.label)}</b>, com <b>${esc(mil1(topW.gems))}</b> diamantes.` : '',
    ].filter(Boolean).join(' ')
    // lista: por data (semanas que abrem e fecham), por diamantes ou por hora
    let list
    if (state.lsort === 'data') {
      const open = state.lweeks?.ym === ym ? state.lweeks.open : [wks[0].w]
      list = wks.map(k => `<details class="hm-card hl-wk" data-week="${k.w}" ${open.includes(k.w) ? 'open' : ''}><summary><span><b>${esc(k.label)}</b><small>${k.ls.length} ${k.ls.length === 1 ? 'live' : 'lives'}</small></span><strong>${esc(mil1(k.gems))}</strong>${ic('chev')}<i><i style="width:${(k.gems / (topW.gems || 1) * 100).toFixed(1)}%"></i></i></summary>${k.ls.map((l, n) => liveCard(l, best.id, false, n)).join('')}</details>`).join('')
    } else {
      const byHour = state.lsort === 'hora'
      const sorted = [...s.ls].sort(byHour ? (a, b) => perHour(b) - perHour(a) : (a, b) => (b.diamonds || 0) - (a.diamonds || 0))
      list = `<div class="hm-card hl-flat">${sorted.map(l => liveCard(l, best.id, byHour)).join('')}</div>`
    }
    body = `
      ${lead ? `<p class="hm-lead">${lead}</p>` : ''}
      <button type="button" class="hm-car" data-live="${best.id}" aria-label="Ver todos os dados da melhor live do mês">
        <span class="hl-bh"><span class="hm-i">${ic('trophy')}</span>Melhor do mês<small>${esc(weekday(best.date))}, ${esc(dm(best.date))}</small>${ic('chev')}</span>
        <span class="hl-bt">${esc(best.title || fmtDate(best.date))}</span><b class="hm-v">${esc(int(Number(best.diamonds) || 0))}</b>
        <span class="hl-bk"><span><b>${perHour(best) ? esc(mil1(perHour(best))) : '—'}</b><small>por hora</small></span><span><b>${best.duration_min ? esc(hours(best.duration_min)) : '—'}</b><small>ao vivo</small></span><span><b>${best.new_followers != null ? `+${esc(int(best.new_followers))}` : '—'}</b><small>seguidores</small></span></span>
      </button>
      <div class="hm-h"><h3>${prev ? `Comparado a ${esc(pName)}` : 'O mês'}</h3>${sameDay ? `<span>até dia ${nowDay}</span>` : ''}</div>
      <div class="hm-card hl-cmp ${prev ? '' : 'solo'}">${cmp}</div>
      ${s.fromSummary ? '<p class="hl-note">Totais do resumo do TikTok, que cobre o mês inteiro. A lista mostra as lives registradas.</p>' : ''}
      <div class="hm-h"><h3>Lives do mês</h3><span>${s.ls.length}</span></div>
      <div class="hl-seg slider" role="group" aria-label="Ordenar" style="--n:3;--i:${state.lsortPrev ?? LSORT.indexOf(state.lsort)}">${[['data', 'Semanas'], ['diamantes', 'Diamantes'], ['hora', 'Por hora']].map(([k, l]) => `<button type="button" data-lsort="${k}" aria-pressed="${state.lsort === k}">${l}</button>`).join('')}</div>
      ${list}`
  }

  const [mw, yw] = new Date(`${ym}-15T12:00`).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }).split(' de ')
  const move = `<button type="button" data-month="-1" aria-label="Mês anterior" ${i === 0 ? 'disabled' : ''}>${ic('back')}</button>|<button type="button" data-month="1" aria-label="Próximo mês" ${i === months.length - 1 ? 'disabled' : ''}>${ic('chev')}</button>`.split('|')
  mini.innerHTML = `<div><b>${esc(compact(s.gems))}</b><span>em ${esc(mName)}</span></div><div class="hl-mv">${move.join('')}</div>`
  view.innerHTML = `
    <div class="lx hm hl">
      <section class="hm-hero">
        <div class="hm-sky" aria-hidden="true"><i></i><i></i><i></i></div>
        <div class="hm-in">
          <div class="hm-bar"><p>Lives</p><button type="button" class="hm-prints" data-prints aria-label="Mandar prints">${ic('cam')}Prints<i class="due" hidden></i></button></div>
          <div class="hl-month">${move[0]}<p>${esc(cap(mw))} ${esc(yw)}<small>${s.ls.length} ${s.ls.length === 1 ? 'live' : 'lives'}</small></p>${move[1]}</div>
          <div class="hl-num" aria-live="polite"><small>diamantes em ${esc(mName)}</small><b>${esc(int(s.gems))}</b><span class="lx-pct">${pill}</span></div>
          ${cal}
          <div class="hl-read">${read}</div>
          <div class="hm-glass">
            <div><small>${ic('live')}por live</small><b>${s.perLive == null ? '—' : esc(mil1(s.perLive))}</b></div>
            <div><small>${ic('gem')}por hora</small><b>${s.perHour == null ? '—' : esc(mil1(s.perHour))}</b></div>
            <div><small>${ic('clock')}ao vivo</small><b>${minM == null ? '—' : esc(hours(minM))}</b></div>
          </div>
        </div>
      </section>
      <section class="lx-sheet hm-sheet">${body}</section>
    </div>`
  pinHero()
  // tocar num dia: o número grande passa a ser o do dia; tocar de novo volta para o mês
  const calEl = view.querySelector('.hl-cal'), big = view.querySelector('.hl-num'), readEl = view.querySelector('.hl-read')
  const month0 = big.innerHTML
  calEl.addEventListener('click', e => {
    const b = e.target.closest('[data-day]'), off = !b || b.getAttribute('aria-pressed') === 'true'
    calEl.querySelectorAll('[data-day]').forEach(x => x.setAttribute('aria-pressed', !off && x === b))
    calEl.classList.toggle('sel', !off)
    if (off) { big.innerHTML = month0; readEl.innerHTML = read; return }
    const d = +b.dataset.day, v = byDay[d - 1], ls = s.ls.filter(l => +l.date.slice(8) === d)
    const name = new Date(`${ls[0].date}T12:00`).toLocaleDateString('pt-BR', { weekday: 'long' }).replace('-feira', '')
    const share = Math.round(v / (s.gems || 1) * 100)
    big.innerHTML = `<small>${esc(name)}, dia ${d}</small><b>${esc(int(v))}</b><span class="lx-pct ${v === top ? 'w' : ''}">${v === top ? '<i>melhor dia</i>do mês' : `<i>${share}%</i>do mês`}</span>`
    const mins = sumOf(ls, 'duration_min')
    readEl.innerHTML = `<span><b>${esc(ls.length > 1 ? `${ls.length} lives` : ls[0].title || 'Live')}</b>${mins ? `, ${esc(hours(mins))}` : ''}</span>${ls.length === 1 ? '<button type="button">Abrir live</button>' : ''}`
    readEl.querySelector('button')?.addEventListener('click', () => openForm('lives', ls[0]))
  })
  view.querySelectorAll('[data-week]').forEach(w => w.addEventListener('toggle', () => { state.lweeks = { ym, open: [...view.querySelectorAll('[data-week][open]')].map(x => x.dataset.week) } }))
  ;[...view.querySelectorAll('[data-month]'), ...mini.querySelectorAll('[data-month]')].forEach(b => b.addEventListener('click', () => {
    state.lmonth = months[i + Number(b.dataset.month)]
    renderLives()
  }))
  slideTo(view.querySelector('.hl-seg.slider'), LSORT.indexOf(state.lsort)); state.lsortPrev = null
  view.querySelectorAll('[data-lsort]').forEach(b => b.addEventListener('click', () => { state.lsortPrev = LSORT.indexOf(state.lsort); state.lsort = b.dataset.lsort; renderLives() }))
  view.querySelector('[data-live]')?.addEventListener('click', e => { state.liveId = e.currentTarget.dataset.live; go('live') })
  view.querySelector('[data-prints]').addEventListener('click', openPrints)
  updateDue()
  bindList(view)
  if (animate) reveal(view)
}

// ---------- Página da live (abre pelo cartão da melhor live do mês) ----------

function renderLive(animate) {
  const view = document.getElementById('view')
  const { lives, withdrawals } = state.data
  const l = lives.find(x => x.id === state.liveId)
  if (!l) return go('lives')
  const ym = l.date.slice(0, 7)
  const ml = lives.filter(x => x.date?.startsWith(ym))
  const rank = [...ml].sort((a, b) => (b.diamonds || 0) - (a.diamonds || 0)).findIndex(x => x.id === l.id) + 1
  const rate = payoutRate(withdrawals, state.rate?.commercial)?.rate
  const gems = Number(l.diamonds) || 0
  const ph = perHour(l)
  const n = v => (v == null ? null : Number(v))
  const dlong = new Date(`${l.date}T12:00`).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }).replace('-feira', '')
  const tag = `${weekday(l.date).toUpperCase()} · ${+l.date.slice(8)} ${monShort(new Date(`${l.date}T12:00`)).toUpperCase()}`
  const mName = monthWord(ym)

  // comparada à média do mês
  const avgPh = avgOf(ml.map(x => ({ v: perHour(x) })), 'v')
  const cmpRows = [
    ['gem', 'Diamantes', gems, avgOf(ml, 'diamonds'), mil1],
    ['clock', 'Por hora', ph, avgPh, mil1],
    ['cal', 'Duração', n(l.duration_min), avgOf(ml, 'duration_min'), v => hours(Math.round(v))],
    ['eye', 'Pico', n(l.peak_viewers), avgOf(ml, 'peak_viewers'), v => int(Math.round(v))],
    ['user', 'Seguidores', n(l.new_followers), avgOf(ml, 'new_followers'), v => '+' + int(Math.round(v))],
  ].filter(([, , a, b]) => a != null && a > 0 && b)
  const cmp = cmpRows.map(([icon, label, a, b, fmt]) => {
    const p = Math.round((a - b) / b * 100), mx = Math.max(a, b), up = p >= 0
    return `<div class="ls-cr"><div class="ls-crh"><span class="si g">${ic(icon)}</span><span class="ls-crl">${esc(label)}<small>média: ${esc(fmt(b))}</small></span><b>${esc(fmt(a))}</b><em class="${up ? 'u' : 'd'}">${up ? '↑' : '↓'} ${Math.abs(p)}%</em></div>
      <div class="ls-cb"><u style="width:${(b / mx * 100).toFixed(0)}%"></u><i class="${up ? '' : 'd'}" style="width:${(a / mx * 100).toFixed(0)}%"></i></div></div>`
  }).join('')
  const avgG = avgOf(ml, 'diamonds')
  const note = !ml.length || ml.length < 2 || !ph || !avgPh ? ''
    : gems >= avgG && ph < avgPh ? 'Rendeu mais no total, mas menos por hora: lives longas tendem a render menos por hora.'
      : gems >= avgG ? 'Acima da média do mês no total e por hora.'
        : ph >= avgPh ? 'Rendeu menos no total, mas mais por hora: foi uma live mais curta e forte.'
          : 'Abaixo da média do mês no total e por hora.'

  const tiles = list => list.filter(([, v]) => v != null && !Number.isNaN(v)).map(([label, v]) => `<div><small>${label}</small><b>${esc(v)}</b></div>`).join('')
  const pub = tiles([
    ['Visualizações', l.views != null ? mil1(l.views) : null], ['Espectadores', l.unique_viewers != null ? mil1(l.unique_viewers) : null], ['Ativos', l.active_viewers != null ? mil1(l.active_viewers) : null],
    ['Pico', l.peak_viewers != null ? int(l.peak_viewers) : null], ['Média ao vivo', l.avg_viewers != null ? int(l.avg_viewers) : null], ['Tempo médio', l.avg_watch_sec != null ? watchTime(l.avg_watch_sec) : null]])
  const eng = tiles([
    ['Curtidas', l.likes != null ? mil1(l.likes) : null], ['Comentários', l.comments != null ? mil1(l.comments) : null], ['Compartilha&shy;mentos', l.shares != null ? mil1(l.shares) : null],
    ['Presentea&shy;dores', l.gifters != null ? int(l.gifters) : null], ['💎 por presenteador', l.gifters ? int(Math.round(gems / l.gifters)) : null], ['💎 por espectador', l.unique_viewers ? dec(gems / l.unique_viewers, 2) : null]])

  // recompensa: a porcentagem da live pelas regras do TikTok
  const pctL = livePct(l.duration_min, l.new_followers)
  const base = pctL - ((l.new_followers ?? 0) >= 5 ? 2 : 0)
  const why = { 38: '38% por 25 min ou mais', 35: '35% por 10 min ou mais', 30: '30% por 5 min ou mais', 20: '20% (menos de 5 min)' }[base] + ((l.new_followers ?? 0) >= 5 ? ' + 2% por 5 novos seguidores' : '')
  const usdV = l.rewards_usd != null ? Number(l.rewards_usd) : gems * 0.01 * pctL / 100
  const same = l.title ? lives.filter(x => x.title === l.title) : []
  const sameBest = same.length ? Math.max(...same.map(x => Number(x.diamonds) || 0)) : 0

  view.innerHTML = `
    <div class="lx ls ld">
      <section class="lx-hero ld-hero">
        <div class="lx-bar"><button type="button" class="lx-prints" data-back>${ic('back')}Lives</button><span>${esc(tag)}</span></div>
        <div class="ld-title"><span class="ld-tag">${ic('trophy')}${rank === 1 ? `melhor live de ${esc(mName)} · 1ª de ${ml.length}` : `${rank}ª de ${ml.length} em ${esc(mName)}`}</span><h2>${esc(l.title || fmtDate(l.date))}</h2><p>${esc(dlong)}${l.duration_min ? ` · ${esc(hours(l.duration_min))} ao vivo` : ''}</p></div>
        <div class="ls-big"><small>DIAMANTES</small><b data-count>${esc(int(gems))}</b><span class="ld-money">≈ ${esc(usd(usdV))}${rate ? ` · ${esc(brl0(usdV * rate))}` : ''}</span></div>
        <div class="lx-glass">
          <div><small><i>${ic('clock')}</i>por hora</small><b class="num">${ph ? esc(mil1(ph)) : '—'}</b></div>
          <div><small><i>${ic('user')}</i>seguidores</small><b class="num">${l.new_followers != null ? `+${esc(int(l.new_followers))}` : '—'}</b></div>
          <div><small><i>${ic('eye')}</i>pico</small><b class="num">${l.peak_viewers != null ? esc(int(l.peak_viewers)) : '—'}</b></div>
        </div>
      </section>
      <section class="lx-sheet">
        ${cmp ? `<div class="lx-block"><div class="lx-row lx-h"><small>COMPARADA À MÉDIA DO MÊS</small><small>${ml.length} LIVES</small></div>
          <div class="nx-card">${cmp}</div>
          <div class="nb-leg"><span><u></u>média do mês</span><span><i></i>esta live</span></div>
          ${note ? `<p class="ld-note">${ic('clock')}<span>${note}</span></p>` : ''}</div>` : ''}
        ${pub ? `<div class="lx-block"><div class="lx-row lx-h"><small>PÚBLICO</small></div><div class="ls-c3">${pub}</div></div>` : ''}
        ${eng ? `<div class="lx-block"><div class="lx-row lx-h"><small>ENGAJAMENTO</small></div><div class="ls-c3 ld-eng">${eng}</div></div>` : ''}
        <div class="lx-block"><div class="lx-row lx-h"><small>RECOMPENSA DA LIVE</small></div>
          <div class="nx-card ld-rw">
            <div><span>Porcentagem</span><b>${pctL}%</b><small>${esc(why)}</small></div>
            <div><span>Em dólares</span><b>${esc(usd(usdV))}</b><small>${esc(int(gems))} diamantes × US$ 0,01 × ${pctL}%${l.rewards_usd != null && Math.abs(usdV - gems * 0.01 * pctL / 100) > 0.5 ? ' (valor do print)' : ''}</small></div>
            ${rate ? `<div><span>Em reais</span><b>≈ ${esc(brl0(usdV * rate))}</b><small>no dólar do último saque (${esc(brlRate(rate))})</small></div>` : ''}
          </div>
          <p class="ld-note">${ic('cal')}<span>Também conta para o semanal da semana (até 13% a mais).</span></p></div>
        ${same.length >= 2 ? `<div class="lx-block"><div class="lx-row lx-h"><small>ESSE TÍTULO</small></div>
          <div class="nx-card ld-tt"><span class="si g">${ic('live')}</span><div><b>${esc(l.title)}</b><small>${same.length} lives com esse título · média ${esc(mil1(avgOf(same, 'diamonds')))}</small></div>${gems === sameBest ? '<em>melhor</em>' : ''}</div></div>` : ''}
        <button type="button" class="ld-edit" data-edit="lives" data-id="${l.id}">${ic('pen')}Editar dados da live</button>
      </section>
    </div>`
  view.querySelector('[data-back]').addEventListener('click', () => go('lives'))
  bindList(view)
  if (animate) reveal(view)
}

// ---------- Estatísticas (abas Público / Engajamento / Ritmo) ----------

const stH = (t, side = '') => `<div class="lx-row lx-h"><small>${t}</small>${side ? `<small>${side}</small>` : ''}</div>`
// pílula de comparação ("↑ 6%"); vazia quando não há com o que comparar
const stPill = (cur, before) => { if (!before || cur == null) return ''; const p = Math.round((cur - before) / before * 100); return `<em class="${p >= 0 ? 'u' : 'd'}">${p >= 0 ? '↑' : '↓'} ${Math.abs(p)}%</em>` }
const stRow = (icon, label, sub, value, pill = '', tone = 'g') => `<div class="nx-row"><span class="si ${tone}">${ic(icon)}</span><div><b>${esc(label)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</div><div class="nx-v"><b>${esc(value)}</b>${pill}</div></div>`
const stNote = (icon, html) => `<p class="ld-note">${ic(icon)}<span>${html}</span></p>`
const stEmpty = msg => `<div class="hs-b"><p class="st-empty">${esc(msg)}</p></div>`
// Estatísticas: título de cada parte, linha com comparação e cartão de barras que respondem ao toque
const hsH = (title, right = '') => `<div class="hm-h"><h3>${esc(title)}</h3>${right ? `<span>${esc(right)}</span>` : ''}</div>`
const hsPct = (cur, before) => { if (!before || cur == null) return '<em></em>'; const p = Math.round((cur - before) / before * 100); return `<em class="${p < 0 ? 'd' : p ? '' : 'z'}">${p ? (p > 0 ? '↑ ' : '↓ ') : ''}${Math.abs(p)}%</em>` }
const hsRow = (icon, label, sub, value, pct = '<em></em>') => `<div><span class="hm-i">${ic(icon)}</span><span><b>${esc(label)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span><b>${esc(value)}</b>${pct}</div>`
function hsBars(items, sel) {
  const top = Math.max(...items.map(x => x.v), 1)
  return `<div class="hm-card hs-bars">${items.map((x, k) => `<div class="hs-d" ${k === sel ? '' : 'hidden'}><p>${esc(x.name)}<small>${esc(x.note || '')}</small></p><div><b>${esc(mil1(x.v))}</b><span>${x.sub || ''}</span></div>
      <dl>${x.kv.map(([a, b]) => `<div><dt>${esc(a)}</dt><dd>${esc(b)}</dd></div>`).join('')}</dl></div>`).join('')}
    <div class="hs-col" style="--n:${items.length}">${items.map((x, k) => `<button type="button" data-bar="${k}" class="${x.v === top ? 'hs-top' : ''}" style="--i:${k}" aria-pressed="${k === sel}" aria-label="${esc(x.name)}: ${esc(mil1(x.v))}"><b>${x.v ? esc(x.v >= 1e6 ? mil1(x.v) : compactK(x.v)) : '0'}</b><u><i style="height:${(x.v / top * 100).toFixed(1)}%"></i></u><span>${esc(x.tick)}</span></button>`).join('')}</div></div>`
}

// semana a semana (segunda a domingo): as últimas 6 até o mês escolhido; a semana em andamento compara com a anterior até o mesmo dia
function weeksCard(lives, ym) {
  const t = today(), monthEnd = `${ym}-${String(new Date(+ym.slice(0, 4), +ym.slice(5), 0).getDate()).padStart(2, '0')}`
  const first = lives.map(l => l.date).filter(Boolean).sort()[0]
  if (!first) return ''
  const mon = d => weekStartOf(new Date(`${d}T12:00`))
  const items = []
  for (let w = mon(monthEnd < t ? monthEnd : t), k = 0; k < 6 && w >= mon(first); k++, w = addDays(w, -7)) {
    const end = addDays(w, 6), now = t >= w && t <= end
    const ls = lives.filter(l => l.date >= w && l.date <= end), v = sumOf(ls, 'diamonds'), min = sumOf(ls, 'duration_min')
    const before = sumOf(lives.filter(l => l.date >= addDays(w, -7) && l.date <= (now ? addDays(t, -7) : addDays(w, -1))), 'diamonds')
    const p = before && v ? Math.round((v - before) / before * 100) : null
    const a = new Date(`${w}T12:00`), b = new Date(`${end}T12:00`)
    items.unshift({ v, tick: `${a.getDate()}–${b.getDate()}`, note: now ? 'esta semana' : '',
      name: a.getMonth() === b.getMonth() ? `${a.getDate()} a ${b.getDate()} de ${monShort(b)}` : `${a.getDate()} ${monShort(a)} a ${b.getDate()} ${monShort(b)}`,
      sub: p == null ? '' : `<em class="${p < 0 ? 'd' : ''}">${p > 0 ? '↑ ' : p < 0 ? '↓ ' : ''}${Math.abs(p)}%</em> da anterior${now ? ' até aqui' : ''}`,
      kv: [['lives', String(ls.length)], ['por hora', min ? mil1(v / (min / 60)) : '—'], ['ao vivo', hours(min)]] })
  }
  if (items.length < 2 || !items.some(x => x.v)) return ''
  return hsH('Semana a semana', 'diamantes') + hsBars(items, items.map(x => x.v > 0).lastIndexOf(true))   // abre na última semana com live
}

// curva do mês: diamantes somados dia a dia, o mês anterior atrás e a previsão pontilhada
function monthCurve(s, prev, ym, total) {
  const t = today(), isCur = ym === t.slice(0, 7), n = new Date(+ym.slice(0, 4), +ym.slice(5), 0).getDate(), last = isCur ? +t.slice(8) : n
  // com o total vindo do resumo do TikTok, a curva das lives é esticada até ele (por isso o "cerca de")
  const cumOf = st => {
    const sum = sumOf(st.ls, 'diamonds'), k = sum ? st.gems / sum : 0, c = [0]
    for (let d = 1; d <= 31; d++) c[d] = c[d - 1] + sumOf(st.ls.filter(l => +l.date.slice(8) === d), 'diamonds') * k
    return c
  }
  if (!sumOf(s.ls, 'diamonds')) return null
  const c = cumOf(s), pc = prev && sumOf(prev.ls, 'diamonds') ? cumOf(prev) : null
  const val = d => (d <= last ? c[d] : s.gems + (total - s.gems) * (d - last) / (n - last))
  const W = 346, H = 138, top = Math.max(total, pc ? pc[n] : 0) * 1.06, x = d => 8 + d / n * (W - 20), y = v => H - 4 - v / top * (H - 14)
  const pts = (f, to) => Array.from({ length: to + 1 }, (_, d) => `${x(d).toFixed(1)},${y(f(d)).toFixed(1)}`).join('L')
  const ex = x(last).toFixed(1), ey = y(c[last]).toFixed(1)
  const about = s.fromSummary ? 'cerca de ' : ''
  const html = `<div class="hs-curve" role="img" aria-label="Diamantes somados dia a dia em ${esc(monthWord(ym))}"><svg viewBox="0 0 ${W} ${H}"><defs><linearGradient id="hsl"><stop stop-color="#5fc98f"/><stop offset="1" stop-color="#dcffb8"/></linearGradient><linearGradient id="hsa" x2="0" y2="1"><stop stop-color="#c6f59a" stop-opacity=".38"/><stop offset="1" stop-color="#c6f59a" stop-opacity="0"/></linearGradient></defs>
    ${[.33, .66, 1].map(k => `<line class="g" x1="8" x2="${W - 12}" y1="${y(top / 1.06 * k).toFixed(1)}" y2="${y(top / 1.06 * k).toFixed(1)}"/>`).join('')}
    ${pc ? `<path class="p" d="M${pts(d => pc[d], n)}"/>` : ''}<path class="a" fill="url(#hsa)" d="M${pts(d => c[d], last)}L${ex},${H - 4}L8,${H - 4}z"/><path class="l" pathLength="1" d="M${pts(d => c[d], last)}"/>
    ${last < n ? `<path class="n" d="M${ex},${ey}L${x(n).toFixed(1)},${y(total).toFixed(1)}"/><circle class="e" cx="${x(n).toFixed(1)}" cy="${y(total).toFixed(1)}" r="4.5" fill="#084c3a" stroke="#d6ffaa" stroke-width="2.5"/>` : ''}
    <g class="e"><circle class="hm-halo" cx="${ex}" cy="${ey}" r="15" fill="#c6f59a" opacity=".5"/><circle cx="${ex}" cy="${ey}" r="6.5" fill="#fff"/><circle cx="${ex}" cy="${ey}" r="3" fill="#0c6a50"/></g>
    <g class="s"><line y1="0" y2="${H - 4}"/><circle class="s2" r="4" fill="#fff" fill-opacity=".75"/><circle class="s1" r="7" fill="#fff"/></g></svg>
    <div class="hs-ax">${[1, 10, 20, n].map(d => `<span style="left:${(x(d) / W * 100).toFixed(1)}%">${d}</span>`).join('')}</div></div>`
  // arrastar mostra o total até aquele dia; tocar de novo no mesmo dia volta
  const bind = root => {
    const el = root.querySelector('.hs-curve'), big = root.querySelector('.hl-num'), read = root.querySelector('.hl-read'), big0 = big.innerHTML, read0 = read.innerHTML
    let shown = 0, down = null
    const at = e => { const b = el.getBoundingClientRect(); return Math.min(Math.max(Math.round(((e.clientX - b.left) / b.width * W - 8) / (W - 20) * n), 1), n) }
    const show = d => {
      if (d === shown) return
      shown = d
      el.classList.toggle('on', !!d)
      if (!d) { big.innerHTML = big0; read.innerHTML = read0; return }
      const v = val(d), day = d <= last ? c[d] - c[d - 1] : 0, X = x(d).toFixed(1)
      const l = el.querySelector('.s line'); l.setAttribute('x1', X); l.setAttribute('x2', X)
      const s1 = el.querySelector('.s1'), s2 = el.querySelector('.s2'); s1.setAttribute('cx', X); s1.setAttribute('cy', y(v).toFixed(1))
      if (pc) { s2.setAttribute('cx', X); s2.setAttribute('cy', y(pc[d]).toFixed(1)) } else s2.style.display = 'none'
      big.innerHTML = `<small>${d > last ? 'previsto ' : ''}até o dia ${d}</small><b>${esc(compact(v))}</b><span class="lx-pct">${d > last ? '<i>previsão</i>no ritmo de hoje' : day ? `<i>+${about}${esc(mil1(day))}</i>no dia` : 'sem live no dia'}</span>`
      read.innerHTML = pc ? `<span><i class="o" style="margin-left:0"></i>${esc(monthWord(prevYm(ym)))} até o dia ${d}: <b>${esc(compact(pc[d]))}</b></span>` : read0
    }
    el.addEventListener('pointerdown', e => { down = { d: at(e), was: shown, moved: false }; try { el.setPointerCapture(e.pointerId) } catch {} ; show(down.d) })
    el.addEventListener('pointermove', e => { if (down) { const d = at(e); if (d !== down.d) down.moved = true; show(d) } })
    el.addEventListener('pointerup', () => { if (down && !down.moved && down.was === down.d) show(0); down = null })
    el.addEventListener('pointercancel', () => { if (down) show(down.was); down = null })
    big.addEventListener('click', () => show(0))
  }
  return { html, bind }
}
// foguinho da sequência: fogo colorido (amarelo → laranja → vermelho) com miolo claro
const FLAME = `<svg class="st-flame" viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="flo" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#ff4d2e"/><stop offset=".55" stop-color="#ff8a1f"/><stop offset="1" stop-color="#ffc24a"/></linearGradient><linearGradient id="fli" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#ffd25c"/><stop offset="1" stop-color="#fff6d6"/></linearGradient></defs><path fill="url(#flo)" stroke="none" d="M12.6 2.2c.5 3.1-1.3 4.8-2.9 6.6C8 10.7 6.2 12.6 6.2 15.5c0 3.5 2.6 6.3 5.9 6.3s5.9-2.6 5.9-6.3c0-2.5-1.1-4.4-2.4-6-.3 1.4-1 2.4-2.1 2.9.5-3.7-.4-7.4-1.9-10.2z"/><path fill="url(#fli)" stroke="none" d="M12.1 21.8c-1.9 0-3.3-1.4-3.3-3.3 0-2 1.3-3.1 2.3-4.5.3 1 .9 1.7 1.7 2 0-1.3.5-2.5 1.3-3.4 1 1.3 1.8 2.8 1.8 4.4 0 2.6-1.6 4.8-3.8 4.8z"/></svg>`

// sequência de dias com live (hoje ainda pode ter live, então a conta começa ontem se hoje não teve)
function streakCard(lives) {
  const days = new Set(lives.map(l => l.date))
  if (!days.size) return ''
  const ymd = d => d.toLocaleDateString('sv-SE')
  const d = new Date()
  const liveToday = days.has(ymd(d))
  if (!liveToday) d.setDate(d.getDate() - 1)
  let streak = 0
  while (days.has(ymd(d))) { streak++; d.setDate(d.getDate() - 1) }
  let best = 0, run = 0
  const all = [...days].sort()
  for (let i = 0; i < all.length; i++) {
    const gap = i ? (new Date(`${all[i]}T12:00`) - new Date(`${all[i - 1]}T12:00`)) / 864e5 : 1
    run = gap === 1 ? run + 1 : 1
    best = Math.max(best, run)
  }
  const cells = Array.from({ length: 14 }, (_, i) => {
    const x = new Date(); x.setDate(x.getDate() - 13 + i)
    const letter = x.toLocaleDateString('pt-BR', { weekday: 'narrow' }).toUpperCase()
    return `<span class="${days.has(ymd(x)) ? 'on' : ''} ${i === 13 ? 'now' : ''}"><i style="--i:${i}"></i>${letter}</span>`
  }).join('')
  const title = streak ? `${streak} ${streak === 1 ? 'dia seguido' : 'dias seguidos'}` : 'Nenhuma live ontem nem hoje'
  const sub = streak && streak >= best ? 'é o seu recorde!' : `${streak ? `${best - streak === 1 ? 'falta 1' : `faltam ${best - streak}`} para o` : 'seu recorde é'} ${streak ? 'recorde de ' : 'de '}${best} ${best === 1 ? 'dia' : 'dias'}${liveToday || !streak ? '' : ', e hoje ainda não teve live'}`
  return `<div class="hm-car hs-str"><div class="hs-sh"><span class="st-fl"><i class="st-glow"></i>${FLAME}</span><div><b>${title}</b><small>${sub}</small></div></div><div class="hs-days">${cells}</div></div>`
}

// Público: visualizações → espectadores → presenteadores → seguidores
function funnelCard(s, prev) {
  const f = st => { const t = k => sumOf(st.agg, k); return { views: t('views'), unique: t('unique_viewers'), gifters: t('gifters'), followers: t('new_followers'), gems: t('diamonds') } }
  const F = f(s)
  if (!F.views || !F.unique) return ''
  const P = prev ? f(prev) : {}
  const rows = [
    hsRow('eye', 'Visualizações', 'total do mês', mil1(F.views), hsPct(F.views, P.views)),
    hsRow('user', 'Espectadores', `${dec(F.unique / F.views * 100, 0)}% das visualizações`, mil1(F.unique), hsPct(F.unique, P.unique)),
    F.gifters ? hsRow('gem', 'Presenteadores', `${dec(F.gifters / F.unique * 100)}% do público`, int(F.gifters), hsPct(F.gifters / F.unique, P.unique ? P.gifters / P.unique : 0)) : '',
    F.followers && hsRow('heart', 'Novos seguidores', `${dec(F.followers / F.unique * 1000)} por mil espectadores`, '+' + int(F.followers), hsPct(F.followers / F.unique, P.unique ? P.followers / P.unique : 0)),
  ].filter(Boolean).join('')
  return `<div class="hs-b">${hsH('Alcance', prev ? `comparado a ${monthWord(prevYm(state.smonth))}` : '')}<div class="hm-card hl-cmp">${rows}</div>
    ${F.gifters ? stNote('gem', `Média de <b>${esc(int(Math.round(F.gems / F.gifters)))}</b> diamantes por presenteador.`) : ''}</div>`
}

// Seu público: gênero, idade e países do mês, comparados com o mês anterior
const COUNTRY = { Brazil: ['🇧🇷', 'Brasil'], Philippines: ['🇵🇭', 'Filipinas'], Italy: ['🇮🇹', 'Itália'], 'United Kingdom': ['🇬🇧', 'Reino Unido'], 'United States': ['🇺🇸', 'Estados Unidos'], Portugal: ['🇵🇹', 'Portugal'], Spain: ['🇪🇸', 'Espanha'], Mexico: ['🇲🇽', 'México'], Indonesia: ['🇮🇩', 'Indonésia'], Germany: ['🇩🇪', 'Alemanha'], France: ['🇫🇷', 'França'], Argentina: ['🇦🇷', 'Argentina'], Japan: ['🇯🇵', 'Japão'], Others: ['', 'Outros'] }
function audienceCard(ym, shown = ym) {
  const row = (state.data.summaries || []).find(r => r.month === ym)
  const a = row?.data
  if (!a || (a.female_pct == null && !a.ages && !a.countries)) return ''
  const b = summaryOf(prevYm(ym)) || {}
  const pName = monthWord(prevYm(ym))
  const pts = (cur, before) => {
    if (before == null || cur == null) return '<em></em>'
    const d = cur - before
    return d === 0 ? '<em>=</em>' : `<em class="${d > 0 ? 'up' : 'dn'}">${d > 0 ? '↑' : '↓'} ${Math.abs(d)} pt</em>`
  }
  const ages = AGE_ORDER.filter(k => a.ages?.[k] != null && a.ages[k] <= 100 && (k !== '13-17' || a.ages[k] > 0)).map(k => [k, a.ages[k]])
  const countries = mergeCountries([], (a.countries || []).map(([n, v]) => [n.replace(/^(?:[A-Z][A-Za-z]{0,2}\s)+(?=[A-Z][a-z])/, ''), v]))
  const topAge = Math.max(...ages.map(([, v]) => v), 1)
  const bc = Object.fromEntries(b.countries || [])
  const fd = b.female_pct != null ? a.female_pct - b.female_pct : 0
  return `<div class="hs-b">${hsH('Seu público')}<div class="hm-card st-aud">
    ${a.female_pct != null ? `
    <div class="st-ah"><h4>Gênero</h4><span class="st-lg"><i class="f"></i>mulheres <i class="m"></i>homens</span></div>
    <div class="st-g"><i style="width:${a.female_pct}%">${a.female_pct}%</i><i style="width:${a.male_pct}%">${a.male_pct}%</i></div>
    ${b.female_pct != null ? `<p class="st-gc">${esc(pName)}: ${b.female_pct}% · ${b.male_pct}%${fd ? ` <em class="${fd > 0 ? 'up' : 'dn'}">${fd > 0 ? '↑' : '↓'} ${Math.abs(fd)} ${Math.abs(fd) === 1 ? 'pt' : 'pts'} mulheres</em>` : ''}</p>` : ''}` : ''}
    ${ages.length ? `<div class="st-ah"><h4>Idade</h4><span>% do público</span></div>
    ${ages.map(([k, v]) => `<div class="cx-yr ${v === topAge ? 'cx-top' : ''}"><span>${k.replace('-', '–')}${b.ages?.[k] != null ? `<small>${esc(pName.slice(0, 3))}.: ${b.ages[k]}%</small>` : ''}</span><i><i style="width:${(v / topAge * 100).toFixed(1)}%"></i></i><b>${v}%</b></div>`).join('')}` : ''}
    ${countries.length ? `<div class="st-ah"><h4>Países</h4><span>${b.countries ? `comparado a ${esc(pName)}` : ''}</span></div>
    ${countries.map(([n, v]) => { const [flag, name] = COUNTRY[n] || ['', n]; return `<div class="st-c"><span>${flag ? flag + ' ' : ''}${esc(name)}</span><b>${v}%</b>${n === 'Others' ? '<em></em>' : pts(v, bc[n])}</div>` }).join('')}` : ''}
    <p class="st-foot">${ic('cal')}${a.period ? `Dados de ${esc(a.period[0].slice(8))} a ${esc(shortDate(`${a.period[1]}T12:00`))}. ` : ''}${ym === today().slice(0, 7) ? `Print de ${esc(shortDate(row.updated_at))}: mande um novo toda semana.` : `Resumo de ${esc(monthWord(ym))}.`}</p>
  </div></div>`
}

// o mês escolhido ainda não tem o resumo do TikTok: usa o último resumo que tem esse dado (de um mês anterior)
const hasAudience = a => a && (a.female_pct != null || a.ages || a.countries)
function lastSummaryMonth(ym, test) {
  return (state.data.summaries || []).filter(r => r.month <= ym && test(r.data)).map(r => r.month).sort().at(-1)
}
const staleNote = (from, shown) => `<div class="st-stale">${ic('cam')}<span>Ainda não chegou o resumo de <b>${esc(monthWord(shown))}</b>: mostrando <b>${esc(monthWord(from))}</b>. Mande os prints do Overview e do Viewer insights para atualizar.</span><button type="button" class="st-cta" data-open-prints>Mandar prints</button></div>`
function summaryCards(ym) {
  const am = lastSummaryMonth(ym, hasAudience)
  // quando o que aparece é de um mês anterior, um aviso no fim
  if (am) return am !== ym ? audienceCard(am, ym).replace(/<\/div>$/, `${staleNote(am, ym)}</div>`) : audienceCard(am, ym)
  return `<div class="hs-b">${hsH('Seu público')}<div class="st-stale">${ic('cam')}<span><b>Seu público</b> (gênero, idade e países) aparece quando você manda os prints do resumo do mês: Overview e Viewer insights.</span><button type="button" class="st-cta" data-open-prints>Mandar prints</button></div></div>`
}

// Engajamento: a cada mil visualizações, por espectador e quanto vale cada mil visualizações
function engagementCard(s, prev, rate) {
  const f = st => {
    const t = k => sumOf(st.agg, k)
    const views = t('views'), unique = t('unique_viewers')
    return { views, com: views ? t('comments') / views * 1000 : null, sha: views ? t('shares') / views * 1000 : null,
      per: unique ? t('diamonds') / unique : null, mil: views && rate ? t('rewards_usd') * rate / views * 1000 : null }
  }
  const F = f(s)
  if (!F.views) return ''
  const P = prev ? f(prev) : {}
  const rows = [
    F.com != null && hsRow('heart', 'Comentários', 'a cada mil visualizações', dec(F.com, 0), hsPct(F.com, P.com)),
    F.sha != null && hsRow('live', 'Compartilhamentos', 'a cada mil visualizações', dec(F.sha, 0), hsPct(F.sha, P.sha)),
    F.per != null && hsRow('gem', 'Diamantes por espectador', 'média do mês', dec(F.per, 2), hsPct(F.per, P.per)),
    F.mil != null && hsRow('usd', 'Mil visualizações', 'renderam em reais', brl0(F.mil), hsPct(F.mil, P.mil)),
  ].filter(Boolean).join('')
  return `<div class="hs-b">${hsH('Interação', prev ? `comparado a ${monthWord(prevYm(state.smonth))}` : '')}<div class="hm-card hl-cmp">${rows}</div></div>`
}

// Retenção: tempo médio assistido e pico médio
function retentionCard(s, prev, ym) {
  const cur = avgOf(s.agg, 'avg_watch_sec')
  if (!cur) return ''
  // resumo do mês e média das lives medem de jeitos diferentes: só compara igual com igual
  const before = prev ? avgOf(prev.agg, 'avg_watch_sec') : 0
  const mixed = prev && before && prev.fromSummary !== s.fromSummary
  const d = before && !mixed ? Math.round(cur - before) : null
  const pName = monthWord(prevYm(ym))
  const top = Math.max(cur, before) * 1.15
  const bar = (label, v, on) => `<div class="cx-yr ${on ? 'cx-cur' : ''}"><span>${esc(label)}</span><i><i style="width:${(v / top * 100).toFixed(1)}%"></i></i><b>${watchTime(v)}</b></div>`
  const peak = avgOf(s.agg, 'peak_viewers'), pPeak = prev && !mixed ? avgOf(prev.agg, 'peak_viewers') : 0
  return `<div class="hs-b">${hsH('Retenção')}<div class="hm-card st-ret">
    <div class="st-rh"><div><small>tempo médio assistido</small><b>${watchTime(cur)}</b></div>${d != null ? `<em class="${d >= 0 ? 'u' : 'd'}">${d ? `${d > 0 ? '↑' : '↓'} ${watchTime(Math.abs(d))}` : 'igual a'} ${d ? 'de ' : ''}${esc(pName)}</em>` : ''}</div>
    ${before ? bar(pName, before, false) : ''}${bar(monthWord(ym), cur, true)}
    ${peak ? `<div class="st-kv"><span>Pico médio por live</span><b>${esc(int(Math.round(peak)))}${pPeak ? ` <small>(${esc(pName.slice(0, 3))}.: ${esc(int(Math.round(pPeak)))})</small>` : ''}</b></div>` : ''}
  </div>${mixed ? stNote('cal', `${esc(cap(monthWord(s.fromSummary ? ym : prevYm(ym))))} vem do resumo do mês do TikTok, que mede o tempo médio de um jeito diferente da média das lives.`) : s.fromSummary ? stNote('cal', 'Do resumo do mês do TikTok.') : ''}</div>`
}

// média de diamantes por live em cada dia da semana (todas as lives), de domingo a sábado
function weekdayCard(lives) {
  const ls = lives.filter(l => l.date && Number(l.diamonds) > 0)
  if (ls.length < 5) return ''
  const names = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado']
  const avg = [0, 1, 2, 3, 4, 5, 6].map(d => {
    const g = ls.filter(l => new Date(`${l.date}T12:00`).getDay() === d)
    return { d, n: g.length, v: g.length ? sumOf(g, 'diamonds') / g.length : 0 }
  })
  const best = avg.reduce((a, b) => (b.v > a.v ? b : a))
  const min = d => sumOf(ls.filter(l => new Date(`${l.date}T12:00`).getDay() === d), 'duration_min')
  const items = avg.map(a => { const h = min(a.d) / 60, g = a.v * a.n; return { v: a.v, tick: names[a.d].slice(0, 3).toLowerCase(), name: names[a.d], note: a === best ? 'seu melhor dia' : '', sub: 'por live, em média', kv: [['lives', String(a.n)], ['por hora', h ? mil1(g / h) : '—'], ['maior live', a.n ? mil1(Math.max(...ls.filter(l => new Date(`${l.date}T12:00`).getDay() === a.d).map(l => Number(l.diamonds)))) : '—']] } })
  return `<div class="hs-b">${hsH('Melhor dia da semana', 'todas as lives')}${hsBars(items, avg.indexOf(best))}</div>`
}
const compactK = v => (v >= 1e6 ? `${dec(v / 1e6, 1)}M` : `${int(Math.round(v / 1e3))}K`)

// diamantes por hora de acordo com o tamanho da live
function durationCard(lives) {
  const ls = lives.filter(l => Number(l.duration_min) > 0 && Number(l.diamonds) > 0)
  if (ls.length < 5) return ''
  const groups = [['Até 1h', 0, 60], ['1h a 2h', 60, 120], ['2h a 3h', 120, 180], ['Mais de 3h', 180, 1e9]].map(([label, a, b]) => {
    const g = ls.filter(l => l.duration_min > a && l.duration_min <= b)
    const h = sumOf(g, 'duration_min') / 60
    return { label, n: g.length, v: h ? sumOf(g, 'diamonds') / h : 0 }
  }).filter(g => g.n)
  const best = groups.reduce((a, b) => (b.v > a.v ? b : a))
  return `<div class="hs-b">${hsH('Duração ideal', 'diamantes por hora')}<div class="hm-card hs-dur">
    ${groups.map(g => `<div class="cx-yr ${g === best ? 'cx-best' : ''}"><span>${g.label}<small>${g.n} ${g.n === 1 ? 'live' : 'lives'}</small></span><i><i style="width:${(g.v / best.v * 100).toFixed(1)}%"></i></i><b>${esc(mil1(g.v))}/h</b></div>`).join('')}
    ${stNote('clock', `Lives de <b>${best.label.toLowerCase()}</b> rendem mais diamantes por hora.`)}</div></div>`
}

// títulos usados mais de uma vez, pela média de diamantes por live
function titlesCard(lives) {
  const by = new Map()
  for (const l of lives) if (l.title && Number(l.diamonds) > 0) by.set(l.title, [...(by.get(l.title) || []), l])
  const rows = [...by].filter(([, g]) => g.length > 1).map(([t, g]) => ({ t, n: g.length, avg: sumOf(g, 'diamonds') / g.length, best: Math.max(...g.map(l => Number(l.diamonds))) }))
    .sort((a, b) => b.avg - a.avg).slice(0, 5)
  if (rows.length < 2) return ''
  return `<div class="hs-b">${hsH('Títulos campeões', 'média por live')}<div class="hm-card st-rk">${rows.map((r, i) => `
    <div class="rk"><span class="pos ${i === 0 ? 'g' : ''}">${i + 1}</span><div class="t"><b>${esc(r.t)}</b><span>${r.n} lives, maior ${esc(mil1(r.best))}</span></div><b>${esc(mil1(r.avg))}</b></div>`).join('')}</div></div>`
}

// recordes desde que as lives são registradas no app
function recordsCard(lives) {
  const top = k => lives.filter(l => Number(l[k]) > 0).reduce((a, l) => (!a || Number(l[k]) > Number(a[k]) ? l : a), null)
  const byMonth = {}
  for (const l of lives) if (l.date) byMonth[l.date.slice(0, 7)] = (byMonth[l.date.slice(0, 7)] || 0) + (Number(l.diamonds) || 0)
  for (const r of state.data.summaries || []) { const g = monthGems(lives, r.month); if (g) byMonth[r.month] = g }
  const bestMonth = Object.entries(byMonth).sort((a, b) => b[1] - a[1])[0]
  const days = [...new Set(lives.map(l => l.date).filter(Boolean))].sort()
  let best = 0, run = 0, bestEnd = null
  days.forEach((d, i) => {
    run = i && (new Date(`${d}T12:00`) - new Date(`${days[i - 1]}T12:00`)) / 864e5 === 1 ? run + 1 : 1
    if (run > best) { best = run; bestEnd = d }
  })
  const fresh = d => d && (Date.now() - new Date(`${d}T12:00`)) / 864e5 <= 7
  const when = d => `${shortDate(`${d}T12:00`)}${fresh(d) ? ', novo recorde' : ''}`
  const gem = top('diamonds'), fol = top('new_followers'), peak = top('peak_viewers')
  const rows = [
    gem && hsRow('trophy', 'Maior live', when(gem.date), mil1(Number(gem.diamonds))),
    fol && hsRow('user', 'Mais seguidores numa live', when(fol.date), '+' + int(fol.new_followers)),
    peak && hsRow('eye', 'Maior pico', when(peak.date), int(peak.peak_viewers)),
    bestMonth && bestMonth[1] && hsRow('cal', 'Melhor mês', new Date(`${bestMonth[0]}-15T12:00`).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }), compact(bestMonth[1])),
    best > 1 && hsRow('flame', 'Maior sequência', `até ${new Date(`${bestEnd}T12:00`).toLocaleDateString('pt-BR')}`, `${best} dias`),
  ].filter(Boolean)
  if (!rows.length) return ''
  return `<div class="hs-b">${hsH('Recordes')}<div class="hm-card hl-cmp solo">${rows.join('')}</div>${stNote('trophy', 'Recordes desde que você começou a registrar as lives no app.')}</div>`
}

const STABS = [['pub', 'Público'], ['eng', 'Engajamento'], ['rit', 'Ritmo']]
function statsPane(tab, s, prev, rate) {
  const { lives } = state.data
  const parts = tab === 'pub' ? [funnelCard(s, prev), summaryCards(state.smonth)]
    : tab === 'eng' ? [engagementCard(s, prev, rate), retentionCard(s, prev, state.smonth)]
      : [weekdayCard(lives), durationCard(lives), titlesCard(lives), recordsCard(lives)]
  const html = parts.filter(Boolean).join('')
  return html || stEmpty(tab === 'rit' ? 'Registre pelo menos 5 lives para ver o seu ritmo.' : 'Mande os prints do resumo do mês (Overview e Viewer insights) ou registre lives com os prints para ver estes números.')
}

// número que conta do zero até o valor, já no formato curto (ex.: 2,77M)
function countFmt(el, target, fmt) {
  if (!el || !target || still()) return
  const t0 = performance.now(), dur = 1300
  const step = t => { const k = Math.min((t - t0) / dur, 1); el.textContent = fmt(target * (1 - (1 - k) ** 4)); if (k < 1) requestAnimationFrame(step) }
  requestAnimationFrame(step)
}

function renderStats(animate) {
  const view = document.getElementById('view')
  const { lives, withdrawals } = state.data
  const current = today().slice(0, 7)
  const months = [...new Set([current, ...lives.map(l => l.date?.slice(0, 7)).filter(Boolean)])].sort()
  if (!months.includes(state.smonth)) state.smonth = current
  const i = months.indexOf(state.smonth)
  const ym = state.smonth
  const s = monthStats(lives, ym)
  const prev = i > 0 ? monthStats(lives, months[i - 1]) : null
  const rate = payoutRate(withdrawals, state.rate?.commercial)?.rate ?? null
  const tab = state.stab || 'pub'

  // projeção (mês em andamento) ou como o mês fechou
  const isCur = ym === current
  const [y, m] = ym.split('-').map(Number)
  const nDays = new Date(y, m, 0).getDate(), day = new Date().getDate()
  const total = isCur ? s.gems / day * nDays : s.gems
  const totalUsd = total * 0.01 * 0.51
  const mName = monthWord(ym), next = monthWord(ymOf(new Date(y, m, 15))).slice(0, 3)
  const pg = prev?.gems ? Math.round((s.gems - prev.gems) / prev.gems * 100) : null
  const brlK = v => (v >= 1e6 ? `R$ ${dec(v / 1e6, 2)}M` : v >= 1e3 ? `R$ ${dec(v / 1e3, 1).replace(/,0$/, '')}K` : brl0(v))
  const [mw, yw] = new Date(`${ym}-15T12:00`).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }).split(' de ')

  const curve = monthCurve(s, prev, ym, total)
  const pName = prev ? monthWord(months[i - 1]) : ''
  const pt = total && prev?.gems ? Math.round((total - prev.gems) / prev.gems * 100) : null   // o mês fechado contra o anterior inteiro
  const wd = [0, 1, 2, 3, 4, 5, 6].map(d => avgOf(lives.filter(l => new Date(`${l.date}T12:00`).getDay() === d), 'diamonds'))
  const strong = lives.length >= 5 ? ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'][wd.indexOf(Math.max(...wd))] : ''
  const lead = [
    !total ? `${s.ls.length ? 'Nenhum diamante registrado' : 'Nenhuma live registrada'} em ${esc(mName)}${isCur ? ' ainda' : ''}.`
      : pt == null ? '' : `${isCur ? `No ritmo de hoje, ${esc(mName)} fecha` : `${esc(cap(mName))} fechou`} <em>${pt ? `${Math.abs(pt)}% ${pt > 0 ? 'acima' : 'abaixo'}` : 'igual'}</em> ${pt ? 'de' : 'a'} ${esc(pName)}.`,
    strong ? `<b>${strong}</b> é o seu dia mais forte.` : '',
  ].filter(Boolean).join(' ')
  const move = `<button type="button" data-smonth="-1" aria-label="Mês anterior" ${i === 0 ? 'disabled' : ''}>${ic('back')}</button>|<button type="button" data-smonth="1" aria-label="Próximo mês" ${i === months.length - 1 ? 'disabled' : ''}>${ic('chev')}</button>`.split('|')
  mini.innerHTML = `<div><b>${total ? esc(compact(total)) : '0'}</b><span>${isCur && total ? 'previsto em' : 'em'} ${esc(mName)}</span></div><div class="hl-mv">${move.join('')}</div>`
  view.innerHTML = `
    <div class="lx hm hl hs st">
      <section class="hm-hero">
        <div class="hm-sky" aria-hidden="true"><i></i><i></i><i></i></div>
        <div class="hm-in">
          <div class="hm-bar"><p>Estatísticas</p><button type="button" class="hm-prints" data-prints aria-label="Mandar prints">${ic('cam')}Prints<i class="due" hidden></i></button></div>
          <div class="hl-month">${move[0]}<p>${esc(cap(mw))} ${esc(yw)}<small>${s.ls.length} ${s.ls.length === 1 ? 'live' : 'lives'}</small></p>${move[1]}</div>
          <div class="hl-num"><small>${total ? `${esc(mName)} ${isCur ? 'deve fechar com' : 'fechou com'}` : `diamantes em ${esc(mName)}`}</small><b data-proj>${total ? esc(compact(total)) : '0'}</b>
            <span class="lx-pct">${isCur && total ? `<i data-now>${esc(compact(s.gems))}</i>até agora, dia ${day} de ${nDays}` : pg != null && total ? `<i>${pg > 0 ? '↑ ' : pg ? '↓ ' : ''}${Math.abs(pg)}%</i>de ${esc(pName)}` : ''}</span></div>
          ${curve ? `${curve.html}<div class="hl-read"><span><i></i>${esc(mName)}${prev?.ls.length ? `<i class="o"></i>${esc(pName)}` : ''}</span><span>arraste na curva</span></div>` : ''}
          <div class="hm-glass">
            <div><small>${ic('usd')}em dólares</small><b>${total ? esc(usdK(totalUsd)) : '—'}</b></div>
            <div><small>${ic('bank')}em reais</small><b>${total && rate ? esc(brlK(totalUsd * rate)) : '—'}</b></div>
            <div><small>${ic('shield')}limite ${esc(next)}.</small><b>${total ? esc(compactUsd(limitFor(totalUsd).tier[1])) : '—'}</b></div>
          </div>
        </div>
      </section>
      <section class="lx-sheet hm-sheet">
        ${lead ? `<p class="hm-lead">${lead}</p>` : ''}
        ${weeksCard(lives, ym)}
        ${lives.length ? streakCard(lives) : ''}
        ${videoTeaser(ym)}
        <div class="hl-seg slider" role="group" aria-label="Assunto" style="--n:3;--i:${STABS.findIndex(([k]) => k === tab)}">${STABS.map(([k, l]) => `<button type="button" data-stab="${k}" aria-pressed="${k === tab}">${l}</button>`).join('')}</div>
        <div data-stpane>${statsPane(tab, s, prev, rate)}</div>
      </section>
    </div>`
  pinHero()
  const root = view.querySelector('.hs')
  curve?.bind(root)
  // barras: tocar numa mostra os números dela
  root.addEventListener('click', e => {
    const b = e.target.closest('[data-bar]')
    if (!b) return
    const box = b.closest('.hs-bars')
    box.querySelectorAll('[data-bar]').forEach(x => x.setAttribute('aria-pressed', x === b))
    box.querySelectorAll('.hs-d').forEach((x, k) => { x.hidden = k !== +b.dataset.bar })
  })
  ;[...view.querySelectorAll('[data-smonth]'), ...mini.querySelectorAll('[data-smonth]')].forEach(b => b.addEventListener('click', () => {
    state.smonth = months[i + Number(b.dataset.smonth)]
    renderStats()
  }))
  const seg = view.querySelector('.hl-seg')
  view.querySelectorAll('[data-stab]').forEach(b => b.addEventListener('click', () => {
    if (b.dataset.stab === state.stab) return
    state.stab = b.dataset.stab
    view.querySelectorAll('[data-stab]').forEach(x => x.setAttribute('aria-pressed', x === b))
    slideTo(seg, STABS.findIndex(([k]) => k === state.stab))
    const pane = view.querySelector('[data-stpane]')
    pane.innerHTML = statsPane(state.stab, s, prev, rate)
    pane.querySelectorAll('[data-open-prints]').forEach(b => b.addEventListener('click', openPrints))
    bindList(pane); reveal(pane)
  }))
  view.querySelector('[data-videos]').addEventListener('click', () => go('videos'))
  view.querySelectorAll('[data-prints], [data-open-prints]').forEach(b => b.addEventListener('click', openPrints))
  updateDue()
  bindList(view)
  if (animate) { reveal(view); countFmt(view.querySelector('[data-proj]'), total, compact) }
}

// ---------- Seus vídeos (abre pelo cartão da Estatísticas) ----------

const ymdOf = d => d.toLocaleDateString('sv-SE')
const addDays = (ymd, n) => { const d = new Date(`${ymd}T12:00`); d.setDate(d.getDate() + n); return ymdOf(d) }
// vídeos gravados por dia: { '2026-11-10': 2, ... }
const videoMap = () => Object.fromEntries((state.data.videoPosts || []).map(r => [r.date, Number(r.count) || 0]))
// dias já passados do mês (o mês em andamento conta até hoje)
const daysSoFar = ym => (ym === today().slice(0, 7) ? new Date().getDate() : new Date(+ym.slice(0, 4), +ym.slice(5), 0).getDate())
function videoMonth(ym, vm = videoMap()) {
  const days = Object.entries(vm).filter(([d]) => d.startsWith(ym))
  const total = days.reduce((a, [, v]) => a + v, 0)
  // só contam os dias desde o primeiro registro: antes disso não dá para saber se teve vídeo
  const first = Object.keys(vm).sort()[0] || ''
  const n = first.slice(0, 7) > ym ? 0 : daysSoFar(ym) - (first.startsWith(ym) ? +first.slice(8) - 1 : 0)
  return { total, withVideo: days.filter(([, v]) => v > 0).length, n, perDay: n ? total / n : 0, recorded: days.length }
}

// cartão da Estatísticas que abre a página
function videoTeaser(ym) {
  const vm = videoMap(), m = videoMonth(ym, vm)
  const joined = summaryOf(ym)?.video_joined
  const sub = [`postados em ${monthWord(ym)}`, joined && `${mil1(joined)} pessoas vieram deles`].filter(Boolean).join(', ')
  return `<button type="button" class="hm-card hs-vid" data-videos aria-label="Abrir seus vídeos"><span class="hm-i">${ic('cam')}</span><span><b>Seus vídeos</b><small>${esc(m.recorded ? sub : 'registre quantos você posta e veja se ajuda as lives')}</small></span><b>${m.recorded ? m.total : ''}</b>${ic('chev')}</button>`
}

const vidDayLabel = d => {
  const t = today()
  const name = d === t ? 'Hoje' : d === addDays(t, -1) ? 'Ontem' : cap(weekday(d))
  return `${name}, ${d.slice(8)}/${d.slice(5, 7)}`
}

// os 7 dias da janela (0 = até hoje): cada vídeo é uma telinha empilhada no dia; tocar no dia escolhe onde gravar
function videoDays(vm, liveDays, fresh) {
  const t = today(), days = Array.from({ length: 7 }, (_, k) => addDays(t, k - 6 - 7 * state.vpage))
  const mx = Math.max(...days.map(d => vm[d] || 0), 1), h = Math.min(30, (98 - 3 * (mx - 1)) / mx)
  return days.map((d, i) => {
    const v = vm[d]
    const tiles = !v ? `<i class="${v === 0 ? 'z' : 'no'}" style="--d:${i};--k:0"></i>`
      : mx > 14 ? `<i class="${d === fresh ? 'new' : ''}" style="--h:${(v / mx * 98).toFixed(1)}px;--d:${i};--k:0"></i>`
        : Array.from({ length: v }, (_, k) => `<i class="${h >= 20 ? 'pl' : ''} ${d === fresh ? 'new' : ''}" style="--h:${h.toFixed(1)}px;--d:${i};--k:${k}"></i>`).join('')
    return `<button type="button" class="hv-d" data-day="${d}" aria-pressed="${d === state.vdate}" aria-label="${esc(vidDayLabel(d))}: ${v ? `${v} ${v === 1 ? 'vídeo' : 'vídeos'}` : 'nenhum vídeo'}${liveDays.has(d) ? ', teve live' : ''}"><b>${v || ''}</b><span>${tiles}</span><small>${d === t ? 'hoje' : esc(weekday(d))}</small><em>${+d.slice(8)}${liveDays.has(d) ? '<u></u>' : ''}</em></button>`
  }).join('')
}

function renderVideos(animate, fresh) {
  const view = document.getElementById('view')
  const { lives } = state.data
  const vm = videoMap(), t = today()
  const ym = state.smonth || t.slice(0, 7), mName = monthWord(ym)
  const m = videoMonth(ym, vm), p = videoMonth(prevYm(ym), vm)
  const dp = m.perDay && p.perDay ? Math.round((m.perDay - p.perDay) / p.perDay * 100) : null
  if (!state.vdate || state.vdate > t) state.vdate = t
  state.vqty ??= 0
  const between = (a, b) => Math.round((new Date(`${b}T12:00`) - new Date(`${a}T12:00`)) / 864e5)
  state.vpage = Math.floor(between(state.vdate, t) / 7)
  const firstDay = Object.keys(vm).sort()[0]
  const liveDays = new Set(lives.map(l => l.date))
  const vids = n => `${n} ${n === 1 ? 'vídeo' : 'vídeos'}`

  // dias seguidos postando (se hoje ainda não teve vídeo, conta até ontem)
  let run = 0
  for (let d = vm[t] ? t : addDays(t, -1); vm[d]; d = addDays(d, -1)) run++

  // vídeo ajuda a live? lives de dias com vídeo (no dia ou na véspera) × sem vídeo, desde o primeiro registro
  const tracked = firstDay ? lives.filter(l => l.date >= firstDay && Number(l.diamonds) > 0) : []
  const withV = tracked.filter(l => (vm[l.date] || 0) + (vm[addDays(l.date, -1)] || 0) > 0)
  const without = tracked.filter(l => !withV.includes(l))
  let vsHtml, help = null
  if (withV.length >= 3 && without.length >= 3) {
    const a = avgOf(withV, 'diamonds'), b = avgOf(without, 'diamonds'), mx = Math.max(a, b)
    help = Math.round((a - b) / b * 100)
    const bar = (label, v, on) => `<div class="hy-r ${on ? 'on' : ''}"><div><span>${label}</span><b>${esc(mil1(v))}</b></div><u><i style="width:${(v / mx * 100).toFixed(1)}%"></i></u></div>`
    const more = [['user', 'Espectadores', 'unique_viewers', ''], ['heart', 'Seguidores novos', 'new_followers', '+']]
      .map(([icon, label, k, plus]) => { const x = avgOf(withV, k), y = avgOf(without, k); return x && y ? hsRow(icon, label, `sem vídeo: ${plus}${mil1(Math.round(y))}`, `${plus}${mil1(Math.round(x))}`, hsPct(x, y)) : '' }).join('')
    vsHtml = `<div class="hm-card hv-vs"><p class="hv-q">${Math.abs(help) >= 5 ? `${Math.abs(help)}% ${help > 0 ? 'mais' : 'menos'} diamantes<small>por live, nos dias com vídeo</small>` : 'Quase igual<small>diamantes por live com e sem vídeo; diferença abaixo de 5% não diz muito</small>'}</p>
      ${bar(`com vídeo, ${withV.length} lives`, a, true)}${bar(`sem vídeo, ${without.length} lives`, b)}${more ? `<div class="hl-cmp">${more}</div>` : '<div style="height:12px"></div>'}</div>
      <p class="hv-n">Conta como "com vídeo" a live do mesmo dia ou do dia seguinte à postagem.</p>`
  } else vsHtml = `<p class="st-empty">Grave os vídeos de mais alguns dias para comparar. Precisa de pelo menos 3 lives com vídeo e 3 sem${tracked.length ? `: até agora são ${withV.length} com e ${without.length} sem` : ''}.</p>`

  // vindos dos vídeos, comparando por dia (o começo do mês não vira "queda")
  const jm = lastSummaryMonth(ym, a => a?.video_joined)
  let joinedHtml = ''
  if (jm) {
    const a = summaryOf(jm), b = summaryOf(prevYm(jm)) || {}, pm = prevYm(jm)
    const perA = a.video_joined / (a.period ? +a.period[1].slice(8) : daysSoFar(jm)), perB = b.video_joined ? b.video_joined / (b.period ? +b.period[1].slice(8) : daysSoFar(pm)) : null
    const share = a.unique_viewers ? a.video_joined / a.unique_viewers * 100 : null, dj = perB ? Math.round((perA - perB) / perB * 100) : 0
    joinedHtml = `<div class="hm-car hv-car"><span class="hl-bh"><span class="hm-i">${ic('user')}</span>Vieram dos seus vídeos<small>${a.period ? `até ${esc(shortDate(`${a.period[1]}T12:00`))}` : esc(monthWord(jm))}</small></span>
      <b class="hm-v">${esc(int(a.video_joined))}</b><p>pessoas entraram na live depois de ver um vídeo seu${share != null ? `, ${esc(dec(share, 1))}% do público do mês` : ''}</p>
      <dl><div><dt>por dia em ${esc(monthWord(jm))}</dt><dd>${esc(int(Math.round(perA)))}${dj ? `<em>${dj > 0 ? '↑' : '↓'} ${Math.abs(dj)}%</em>` : ''}</dd></div>${perB ? `<div><dt>por dia em ${esc(monthWord(pm))}</dt><dd>${esc(int(Math.round(perB)))}</dd></div>` : ''}</dl></div>
      ${jm !== ym ? `<div class="hs-b">${staleNote(jm, ym)}</div>` : ''}`
  }

  // vídeos × diamantes por semana (segunda a domingo), desde o primeiro registro
  let wkHtml = ''
  if (firstDay) {
    const weeks = []
    for (let w = weekStartOf(new Date()), k = 0; k < 6 && w >= weekStartOf(new Date(`${firstDay}T12:00`)); k++, w = addDays(w, -7)) {
      const days = Array.from({ length: 7 }, (_, i) => addDays(w, i)), ls = lives.filter(l => days.includes(l.date) && Number(l.diamonds) > 0)
      weeks.unshift({ w, end: days[6], v: days.reduce((a, d) => a + (vm[d] || 0), 0), n: ls.length, past: days.filter(d => d <= t && d >= firstDay).length, g: ls.length ? sumOf(ls, 'diamonds') / ls.length : 0 })
    }
    const ok = weeks.filter(x => x.g)
    if (ok.length >= 3) {
      const H = 124, top = Math.max(...weeks.map(x => x.v), 1), lo = Math.min(...ok.map(x => x.g)) * .9, hi = Math.max(...ok.map(x => x.g)) * 1.04
      const y = g => (hi > lo ? H - (g - lo) / (hi - lo) * H : H / 2), sel = weeks.findLastIndex(x => x.g)
      const name = x => `${+x.w.slice(8)}${x.w.slice(5, 7) === x.end.slice(5, 7) ? '' : ` de ${monShort(new Date(`${x.w}T12:00`))}`} a ${+x.end.slice(8)} de ${monShort(new Date(`${x.end}T12:00`))}`
      const med = ok.map(x => x.v).sort((a, b) => a - b)[Math.floor(ok.length / 2)], many = ok.filter(x => x.v >= med), few = ok.filter(x => x.v < med), avg = xs => sumOf(xs, 'g') / xs.length
      const diff = many.length && few.length ? Math.round((avg(many) - avg(few)) / avg(few) * 100) : null
      wkHtml = `<div class="hs-b">${hsH('Vídeos e diamantes', 'por semana')}<div class="hm-card hv-wk">
        ${weeks.map((x, k) => `<div class="hs-d" ${k === sel ? '' : 'hidden'}><p>${esc(name(x))}<small>${x.w === weekStartOf(new Date()) ? 'em andamento' : ''}</small></p><div><b>${vids(x.v)}</b></div><dl><div><dt>por dia</dt><dd>${esc(dec(x.past ? x.v / x.past : 0, 1))}</dd></div><div><dt>lives</dt><dd>${x.n}</dd></div><div><dt>diamantes por live</dt><dd>${x.g ? esc(mil1(x.g)) : '—'}</dd></div></dl></div>`).join('')}
        <div class="hv-c"><svg viewBox="0 0 ${weeks.length * 100} ${H}" preserveAspectRatio="none" aria-hidden="true"><polyline pathLength="1" points="${weeks.map((x, k) => (x.g ? `${k * 100 + 50},${y(x.g).toFixed(1)}` : '')).filter(Boolean).join(' ')}"/></svg>
          <div class="hv-cb" style="--n:${weeks.length}">${weeks.map((x, k) => `<button type="button" data-bar="${k}" style="--i:${k}" aria-pressed="${k === sel}" aria-label="${esc(name(x))}: ${vids(x.v)}"><b>${x.v}</b><u><i style="height:${(x.v / top * 100).toFixed(1)}%"></i></u><span>${+x.w.slice(8)}/${+x.w.slice(5, 7)}</span>${x.g ? `<s style="top:${(22 + y(x.g)).toFixed(1)}px"></s>` : ''}</button>`).join('')}</div></div>
        <div class="hv-lg"><span><i></i>vídeos</span><span><u></u>diamantes por live</span></div></div>
        ${diff != null ? `<p class="hv-n">Nas semanas com ${med} vídeos ou mais, as lives renderam <b>${Math.abs(diff) >= 5 ? `${Math.abs(diff)}% ${diff > 0 ? 'mais' : 'menos'}` : 'quase igual'}</b>. É uma tendência, não uma prova: outras coisas também mudam de uma semana para outra.</p>` : ''}</div>`
    }
  }

  // mês a mês: vídeos gravados e pessoas vindas dos vídeos
  const months = [...new Set(Object.keys(vm).map(d => d.slice(0, 7)))].sort().reverse()
  const monthsHtml = months.length ? `<div class="hs-b">${hsH('Mês a mês')}<div class="hm-card hl-cmp solo">${months.map(mm => { const x = videoMonth(mm, vm), j = summaryOf(mm)?.video_joined
    return hsRow('cal', cap(monthWord(mm)) + (mm.slice(0, 4) !== t.slice(0, 4) ? ` de ${mm.slice(0, 4)}` : ''), j ? `trouxe ${mil1(j)} pessoas` : `${dec(x.perDay, 1)} por dia`, vids(x.total)) }).join('')}</div></div>` : ''

  const often = m.perDay >= .95 ? `${dec(m.perDay, 1).replace(',0', '')} ${m.perDay >= 1.95 ? 'vídeos' : 'vídeo'} por dia` : m.perDay > .65 ? 'quase todo dia' : `1 vídeo a cada ${int(Math.round(1 / m.perDay))} dias`
  const lead = [m.total ? `Você posta <em>${esc(often)}</em>${ym === t.slice(0, 7) ? '' : ` em ${esc(mName)}`}.` : 'Toque num dia ali em cima e grave quantos vídeos você postou.',
    help == null ? '' : `Nos dias com vídeo, suas lives rendem <b>${Math.abs(help) >= 5 ? `${Math.abs(help)}% ${help > 0 ? 'mais' : 'menos'}` : 'quase igual'}</b>.`].filter(Boolean).join(' ')
  view.innerHTML = `
    <div class="lx hm hl hs hw hv">
      <section class="hm-hero">
        <div class="hm-sky" aria-hidden="true"><i></i><i></i><i></i></div>
        <div class="hm-in">
          <div class="hm-bar"><p>Seus vídeos</p><button type="button" class="hm-prints" data-back aria-label="Voltar para Estatísticas">${ic('back')}Voltar</button></div>
          <div class="hl-num"><small>vídeos em ${esc(mName)}</small><b data-vtotal>${m.total}</b><span class="lx-pct">${dp ? `<i>${dp > 0 ? '↑' : '↓'} ${Math.abs(dp)}%</i>por dia sobre ${esc(monthWord(prevYm(ym)))}` : m.recorded ? `<i>${m.withVideo} de ${m.n}</i>dias com vídeo` : 'nada gravado ainda'}</span></div>
          <div class="hv-nav"><button type="button" data-vpage="1" aria-label="7 dias antes">${ic('back')}</button><label>${ic('cal')}<span data-vrange></span><input type="date" data-vdate value="${state.vdate}" max="${t}" aria-label="Escolher outro dia"></label><button type="button" data-vpage="-1" aria-label="7 dias depois">${ic('chev')}</button></div>
          <div class="hv-days ${animate ? 'in' : ''}"></div>
          <p class="hv-leg"><u></u>teve live no dia</p>
          <div class="hv-rec">
            <div class="hv-rh"><div><b data-vdl></b><small data-vwas></small></div><button type="button" data-vclear>Apagar</button></div>
            <div class="hv-rr"><div class="hv-step"><button type="button" data-vc="-1" aria-label="Tirar um vídeo">−</button><b data-vcount aria-live="polite">${state.vqty}</b><button type="button" data-vc="1" aria-label="Somar um vídeo">+</button></div><button type="button" class="hw-cta" data-vsave ${state.vqty ? '' : 'disabled'}>Gravar</button></div>
          </div>
        </div>
      </section>
      <section class="lx-sheet hm-sheet">
        <p class="hm-lead">${lead}</p>
        ${m.recorded ? `<div class="hm-card hv-kv"><dl class="hw-kv"><div><dt>dias com vídeo</dt><dd>${m.withVideo} de ${m.n}</dd></div><div><dt>por dia</dt><dd>${esc(dec(m.perDay, 1))}</dd></div><div><dt>dias seguidos</dt><dd>${run}</dd></div></dl></div>` : ''}
        ${joinedHtml}
        <div class="hs-b">${hsH('Vídeo ajuda a live?', firstDay ? `desde ${shortDate(`${firstDay}T12:00`)}` : '')}${vsHtml}</div>
        ${wkHtml}${monthsHtml}
      </section>
    </div>`

  const root = view.querySelector('.hv'), q = s => root.querySelector(s), box = q('.hv-days')
  const pick = () => {   // o dia escolhido: rótulo, o que já tem gravado e o botão Apagar
    const v = videoMap()[state.vdate]
    q('[data-vdl]').textContent = vidDayLabel(state.vdate)
    q('[data-vwas]').textContent = v ? `já tem ${vids(v)}, gravar substitui` : 'nenhum vídeo gravado'
    q('[data-vclear]').hidden = !v
    box.querySelectorAll('[data-day]').forEach(b => b.setAttribute('aria-pressed', b.dataset.day === state.vdate))
    q('[data-vdate]').value = state.vdate
  }
  const drawDays = () => {
    box.innerHTML = videoDays(videoMap(), liveDays, fresh)
    const a = addDays(t, -6 - 7 * state.vpage), b = addDays(t, -7 * state.vpage)
    q('[data-vrange]').textContent = state.vpage ? `${shortDate(`${a}T12:00`)} a ${shortDate(`${b}T12:00`)}` : 'Últimos 7 dias'
    q('[data-vpage="-1"]').disabled = !state.vpage
    pick()
  }
  drawDays()
  pinHero()
  box.addEventListener('click', e => { const b = e.target.closest('[data-day]'); if (b) { state.vdate = b.dataset.day; pick() } })
  root.querySelectorAll('[data-vpage]').forEach(b => b.addEventListener('click', () => {
    const step = +b.dataset.vpage
    fresh = null; box.classList.remove('in')
    state.vpage = Math.max(0, state.vpage + step); state.vdate = [addDays(state.vdate, -7 * step), t].sort()[0]
    drawDays()
  }))
  q('[data-vdate]').addEventListener('change', e => {
    if (!e.target.value) return
    fresh = null; box.classList.remove('in')
    state.vdate = e.target.value > t ? t : e.target.value
    state.vpage = Math.floor(between(state.vdate, t) / 7)
    drawDays()
  })
  root.querySelector('.hv-wk')?.addEventListener('click', e => {
    const b = e.target.closest('[data-bar]'), w = e.currentTarget
    if (!b) return
    w.querySelectorAll('[data-bar]').forEach(x => x.setAttribute('aria-pressed', x === b))
    w.querySelectorAll('.hs-d').forEach((x, k) => { x.hidden = k !== +b.dataset.bar })
  })
  q('[data-back]').addEventListener('click', () => go('stats'))
  root.querySelectorAll('[data-open-prints]').forEach(b => b.addEventListener('click', openPrints))
  const count = q('[data-vcount]'), save = q('[data-vsave]')
  const bump = () => { count.classList.remove('bump'); void count.offsetWidth; count.classList.add('bump') }
  root.querySelectorAll('[data-vc]').forEach(b => b.addEventListener('click', () => {
    state.vqty = Math.max(0, Math.min(30, state.vqty + Number(b.dataset.vc)))
    count.textContent = state.vqty; save.disabled = !state.vqty; bump()
  }))
  const put = async (date, n) => {
    const { error } = await sb.from('video_posts').upsert({ date, count: n, updated_at: new Date().toISOString() }, { onConflict: 'user_id,date' })
    if (error) toast(/video_posts/.test(error.message) ? 'Falta criar a tabela dos vídeos no Supabase (migração 006).' : 'Erro ao gravar: ' + error.message)
    return !error
  }
  q('[data-vclear]').addEventListener('click', async () => {
    const date = state.vdate
    if (!confirm(`Apagar os vídeos de ${date.slice(8)}/${date.slice(5, 7)}?`) || !await put(date, 0)) return
    toast('Dia zerado')
    await load('videoPosts')
    if (state.tab === 'videos') renderVideos(false)
  })
  save.addEventListener('click', async () => {
    if (save.disabled) return
    const n = state.vqty, date = state.vdate
    save.disabled = true
    if (!await put(date, n)) { save.disabled = false; return }
    state.vqty = 0
    if (still()) save.textContent = 'Gravado'; else { save.classList.add('ok'); save.innerHTML = CHECK }
    count.textContent = 0; bump()
    toast(`${n} ${n === 1 ? 'vídeo gravado' : 'vídeos gravados'} em ${date.slice(8)}/${date.slice(5, 7)}`)
    await load('videoPosts')
    if (state.tab === 'videos' && root.isConnected) { fresh = date; box.classList.remove('in'); drawDays() }   // as telinhas caem no dia
    setTimeout(() => { if (state.tab === 'videos') renderVideos(false) }, 1100)
  })
  if (animate) { reveal(root); if (m.total) countFmt(q('[data-vtotal]'), m.total, v => int(Math.round(v))) }
}

// ---------- Recompensas ----------

const CHECK = '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>'
const pct = v => `${new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 }).format(v)}%`
const usd0 = v => 'US$ ' + new Intl.NumberFormat('pt-BR').format(v)
const num = v => Number(String(v ?? '').replace(/\./g, '').replace(',', '.')) || 0
const shortDate = d => new Date(d).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
const METHOD = { payoneer: 'Payoneer', pix: 'Pix' }
const BANK = { inter: 'Inter', nubank: 'Nubank' }
const SUB_TABS = { saldo: 'Saldo', missoes: 'Missões', limite: 'Limite', regras: 'Regras' }

async function loadSettings() {
  const { data } = await sb.from('settings').select('*').maybeSingle()
  return (state.data.settings = data || { daily_limit_usd: 5000 })
}

// quanto falta para o semanal cair (segunda à 1h)
function untilText(ms) {
  const h = Math.max(Math.ceil(ms / 3600e3), 1), d = Math.floor(h / 24), x = h % 24
  return d ? `em ${d} ${d === 1 ? 'dia' : 'dias'}${x && d < 3 ? ` e ${x}h` : ''}` : `em ${h}h`
}

function renderRewards(animate) {
  const view = document.getElementById('view')
  const L = ledger(state.data)
  const payout = payoutRate(state.data.withdrawals, state.rate?.commercial)
  const rate = payout?.rate, ctx = { L, payout, rate }
  const ym = today().slice(0, 7), mName = monthWord(ym)
  const wds = state.data.withdrawals.filter(w => w.date?.startsWith(ym)), received = wds.reduce((a, w) => a + got(w), 0)
  const earned = monthEarned(state.data, ym)
  const end = weekEndOf(L.current), left = end - new Date(), wk = Math.min(Math.max(1 - left / (7 * 864e5), .03), 1)
  const real = v => (rate ? brl0(v * rate) : '')
  // o caminho do dinheiro: tocar num ponto mostra ele no número grande
  const stops = {
    wait: { icon: 'cal', label: 'a receber', short: L.snap ? usd0(Math.round(L.upcoming.usd)) : '—', small: `cai segunda, ${shortDate(end)}, à 1h`, big: L.snap ? usd(L.upcoming.usd) : '—', pill: L.snap && rate ? `<i>${esc(real(L.upcoming.usd))}</i>${esc(untilText(left))}` : L.snap ? esc(untilText(left)) : 'falta o print de Upcoming rewards' },
    ready: { icon: 'usd', label: 'disponível', short: L.snap ? usd0(Math.round(L.available)) : '—', small: 'disponível para sacar', big: L.snap ? usd(L.available) : '—', pill: L.snap && rate ? `<i>${esc(real(Math.max(L.available - WITHDRAW_FEE_USD, 0)))}</i>cai na sua conta` : L.snap ? '' : 'falta o print de Upcoming rewards' },
    bank: { icon: 'bank', label: 'na sua conta', short: brl0(received), small: `caiu na sua conta em ${mName}`, big: brl0(received), pill: wds.length ? `<i>${wds.length} ${wds.length === 1 ? 'saque' : 'saques'}</i>o último em ${esc(shortDate(`${wds.map(w => w.date).sort().at(-1)}T12:00`))}` : `nenhum saque em ${esc(mName)}` },
  }
  if (!stops[state.rstop]) state.rstop = 'ready'
  const big = k => `<small>${esc(stops[k].small)}</small><b>${esc(stops[k].big)}</b><span class="lx-pct">${stops[k].pill}</span>`
  const lead = [
    earned ? `${esc(cap(mName))} já rendeu <em>${rate ? esc(brl0(earned * rate)) : esc(usd(earned))}</em>.` : `Ainda não há recompensas em ${esc(mName)}.`,
    L.snap && L.upcoming.usd >= 1 ? `Na segunda à 1h ${L.upcoming.usd >= 2 ? 'caem' : 'cai'} mais <b>${esc(usd0(Math.round(L.upcoming.usd)))}</b> do semanal.` : '',
  ].filter(Boolean).join(' ')
  const tabs = Object.keys(SUB_TABS)
  mini.innerHTML = `<div><b>${L.snap ? esc(usd(L.available)) : '—'}</b><span>disponível</span></div><button type="button" class="hw-ms" data-wopen>Sacar</button>`
  view.innerHTML = `
    <div class="lx hm hl hw">
      <section class="hm-hero">
        <div class="hm-sky" aria-hidden="true"><i></i><i></i><i></i></div>
        <div class="hm-in">
          <div class="hm-bar"><p>Recompensas</p><button type="button" class="hm-prints" data-prints aria-label="Mandar prints">${ic('cam')}Prints<i class="due" hidden></i></button></div>
          <div class="hl-num" aria-live="polite">${big(state.rstop)}</div>
          <div class="hw-path">
            <svg viewBox="0 0 300 56" preserveAspectRatio="none" aria-hidden="true"><path class="b" d="M50,28Q100,60 150,28Q200,60 250,28"/><path class="f" pathLength="100" stroke-dasharray="${(wk * 100).toFixed(1)} 200" d="M50,28Q100,60 150,28"/><path class="r" pathLength="100" d="M50,28Q100,60 150,28"/><path class="r r2" pathLength="100" d="M150,28Q200,60 250,28"/></svg>
            ${Object.entries(stops).map(([k, x]) => `<button type="button" data-stop="${k}" aria-pressed="${k === state.rstop}"><i>${ic(x.icon)}</i><small>${x.label}</small><b>${esc(x.short)}</b></button>`).join('')}
          </div>
          <button type="button" class="hw-cta" data-wopen>${ic('plus')}Registrar saque</button>
          <div class="hw-src"><span>${L.snap ? `saldo do print de ${esc(shortDate(L.snap.taken_at))}` : 'sem print ainda'}</span><span>${rate ? `US$ 1 = ${esc(brlRate(rate))}` : ''}</span></div>
        </div>
      </section>
      <section class="lx-sheet hm-sheet">
        <p class="hm-lead">${lead}</p>
        ${L.snap ? '' : `<div class="hs-b"><div class="st-stale">${ic('cam')}<span>Mande o print de <b>Upcoming rewards</b> (Content rewards) para o app saber o seu saldo.</span><button type="button" class="st-cta" data-open-prints>Mandar prints</button></div></div>`}
        <div class="hl-seg slider" role="group" aria-label="Assunto" style="--n:4;--i:${tabs.indexOf(state.rtab)}">${Object.entries(SUB_TABS).map(([id, label]) => `<button type="button" data-rtab="${id}" aria-pressed="${state.rtab === id}">${label}</button>`).join('')}</div>
        <div id="rpanel"></div>
      </section>
    </div>`
  pinHero()
  updateDue()
  const root = view.querySelector('.hw'), pane = root.querySelector('#rpanel')
  const draw = anim => {
    pane.innerHTML = { saldo: saldoPanel, missoes: missoesPanel, limite: limitePanel, regras: regrasPanel }[state.rtab](ctx)
    ;({ saldo: bindSaldo, missoes: bindMissoes })[state.rtab]?.(pane, ctx)
    if (anim) reveal(pane)
  }
  draw(false)
  root.querySelectorAll('[data-stop]').forEach(b => b.addEventListener('click', () => {
    state.rstop = b.dataset.stop
    root.querySelectorAll('[data-stop]').forEach(x => x.setAttribute('aria-pressed', x === b))
    root.querySelector('.hl-num').innerHTML = big(state.rstop)
  }))
  root.querySelectorAll('[data-rtab]').forEach(b => b.addEventListener('click', () => {
    if (b.dataset.rtab === state.rtab) return
    state.rtab = b.dataset.rtab
    root.querySelectorAll('[data-rtab]').forEach(x => x.setAttribute('aria-pressed', x === b))
    slideTo(root.querySelector('.hl-seg'), tabs.indexOf(state.rtab))
    draw(true)
  }))
  root.querySelectorAll('[data-prints], [data-open-prints]').forEach(b => b.addEventListener('click', openPrints))
  ;[...root.querySelectorAll('[data-wopen]'), ...mini.querySelectorAll('[data-wopen]')].forEach(b => b.addEventListener('click', () => openWithdraw(ctx)))
  if (animate) reveal(root)
  // veio do botão Sacar do Início: já abre o registro do saque
  if (state.toWithdraw) { state.toWithdraw = false; openWithdraw(ctx) }
}

const got = w => (w.amount_usd - WITHDRAW_FEE_USD) * w.rate_brl

function saldoPanel({ L, rate }) {
  const wds = state.data.withdrawals
  const ym = today().slice(0, 7), mName = monthWord(ym)
  const earned = monthEarned(state.data, ym)
  const fromLives = sumOf(state.data.lives.filter(l => l.date?.startsWith(ym)), 'rewards_usd'), weekly = earned - fromLives
  const entries = [
    ...(L.credit ? [{ when: L.credit.at, icon: 'cal', label: 'Semanal', sub: `semana de ${shortDate(`${L.credit.week}T12:00`)}`, usd: L.credit.usd }] : []),
    ...state.data.lives.filter(l => l.rewards_usd != null).slice(0, 5).map(l => ({ when: new Date(`${l.date}T12:00`), icon: 'live', label: `Live, ${shortDate(`${l.date}T12:00`)}`, sub: l.title || '', usd: l.rewards_usd })),
  ].sort((a, b) => b.when - a.when).slice(0, 6)
  const r = reportData(wds)
  return `
    ${earned ? `<div class="hs-b">${hsH(`Ganho de ${mName}`, rate ? 'estimado' : '')}<div class="hm-card hw-m">
      <b class="hw-big">${rate ? esc(brl0(earned * rate)) : esc(usd(earned))}</b><p class="hw-sub">${esc(usd(earned))} em lives e semanais</p>
      <div class="hw-sp"><i style="width:${(fromLives / earned * 100).toFixed(1)}%"></i>${weekly >= 1 ? `<i style="width:${(weekly / earned * 100).toFixed(1)}%"></i>` : ''}</div>
      <dl class="hw-kv"><div><dt><i></i>nas lives</dt><dd>${esc(usd0(Math.round(fromLives)))}</dd></div><div><dt><i></i>semanais</dt><dd>${esc(usd0(Math.round(weekly)))}</dd></div><div><dt>já sacado</dt><dd>${esc(usd0(Math.round(sumOf(wds.filter(w => w.date?.startsWith(ym)), 'amount_usd'))))}</dd></div></dl>
    </div></div>` : ''}
    <div class="hs-b">${hsH('Seus saques')}${r ? `<div class="hm-car hw-acc">
        <span class="hl-bh"><span class="hm-i">${ic('bank')}</span>${esc(cap(monthWord(r.ym)))}${r.ym.slice(0, 4) !== ym.slice(0, 4) ? ` de ${r.ym.slice(0, 4)}` : ''}${r.months.length > 1 ? `<span class="hw-mv"><button type="button" data-wmonth="-1" aria-label="Mês anterior" ${r.i === 0 ? 'disabled' : ''}>${ic('back')}</button><button type="button" data-wmonth="1" aria-label="Próximo mês" ${r.i === r.months.length - 1 ? 'disabled' : ''}>${ic('chev')}</button></span>` : ''}</span>
        <b class="hm-v">${esc(brl(r.total))}</b><p>caiu na sua conta em ${r.ws.length} ${r.ws.length === 1 ? 'saque' : 'saques'}</p>
        <button type="button" class="hw-rep" data-report>${ic('text')}Relatório para o contador</button>
      </div>
      <div class="hm-card hl-flat">${r.ws.slice().reverse().map(w => `<button type="button" class="hm-lv hw-w" data-withdrawal="${w.id}" aria-label="Excluir saque de ${esc(shortDate(`${w.date}T12:00`))}">
        <span class="hm-dt"><b>${+w.date.slice(8)}</b><small>${esc(weekday(w.date))}</small></span>
        <span class="hm-lt"><b>${esc(METHOD[w.method] || 'Payoneer')}, ${esc(BANK[w.bank] || 'Inter')}</b><small>a R$ ${esc(dec(Number(w.rate_brl), 4))}</small></span>
        <span class="hm-lg"><b>${esc(brl0(got(w)))}</b><small>${esc(usd0(Math.round(w.amount_usd)))}</small></span></button>`).join('')}</div>`
    : '<p class="st-empty">Nenhum saque registrado ainda.</p>'}</div>
    ${entries.length ? `<div class="hs-b">${hsH('Últimas entradas')}<div class="hm-card hl-cmp hw-in">${entries.map(e => hsRow(e.icon, e.label, e.sub, `+${usd(e.usd)}`)).join('')}</div></div>` : ''}`
}

// Registrar saque: janela que abre pelo botão do topo, pela barrinha e pelo Sacar do Início
function openWithdraw({ L, rate }) {
  const last = state.data.withdrawals[0]
  const lastRate = last?.rate_brl ?? (rate ? rate.toFixed(4) : '')
  const via = last?.method || 'payoneer', bank = last?.bank || 'inter'
  const limit = currentLimit().usd, max = L.snap ? Math.min(L.available, limit) : 0
  const seg = (name, opts, on) => `<div class="seg2 slider" data-pick="${name}" style="--n:2;--i:${Object.keys(opts).indexOf(on)}">${Object.entries(opts).map(([k, l]) => `<button type="button" data-v="${k}" aria-pressed="${k === on}">${l}</button>`).join('')}</div>`
  sheet.innerHTML = `
    <form class="sheet-body hw-f" id="w-form">
      <div class="sheet-head"><button type="button" class="link" data-close>Cancelar</button><strong>Registrar saque</strong><span></span></div>
      <div class="hw-amt"><label for="w-amount">Quanto você sacou no TikTok</label><div><span>US$</span><input id="w-amount" name="amount" type="text" inputmode="decimal" placeholder="0,00" autocomplete="off" required></div>
        ${max >= 9 ? '<p class="hw-q"><button type="button" data-max></button></p>' : ''}</div>
      <div class="opt"><span>Saque via</span>${seg('method', METHOD, via)}</div>
      <div class="opt"><span>Caiu no</span>${seg('bank', BANK, bank)}</div>
      <input type="hidden" name="method" value="${via}"><input type="hidden" name="bank" value="${bank}">
      <div class="grid">
        <label class="field" for="w-rate"><span id="w-rate-lbl">${via === 'pix' ? 'Cotação do Pix' : 'Dólar no Payoneer'}</span><input id="w-rate" name="rate" type="text" inputmode="decimal" value="${esc(String(lastRate).replace('.', ','))}" required></label>
        <label class="field" for="w-date"><span>Data</span><input id="w-date" name="date" type="date" value="${today()}"></label>
      </div>
      <div class="hw-get"><small>Cai na sua conta<br>sem a taxa de US$ 3</small><b id="w-total">R$ 0,00</b></div>
      <p class="hint" id="w-warn" role="status"></p>
      <button class="btn primary" type="submit">Registrar saque</button>
    </form>`
  const form = sheet.querySelector('#w-form')
  // o atalho respeita o disponível, o limite do dia e o teto do Pix
  const cap1 = () => Math.floor(Math.min(max, form.method.value === 'pix' ? 2500 : Infinity) * 100 + 1e-6) / 100
  const calc = () => {
    const chip = sheet.querySelector('[data-max]')
    if (chip) chip.textContent = `${cap1() < Math.floor(L.available * 100) / 100 ? 'Máximo' : 'Tudo'}: ${usd(cap1())}`
    const amount = num(form.amount.value), r = num(form.rate.value), pix = form.method.value === 'pix'
    sheet.querySelector('#w-total').textContent = brl(Math.max(amount - WITHDRAW_FEE_USD, 0) * r)
    sheet.querySelector('#w-warn').textContent =
      amount && amount < 9 ? 'O saque mínimo é US$ 9.'
      : pix && amount > 2500 ? 'Pelo Pix, cada saque vai até US$ 2.500.'
      : amount > limit ? `Seu limite é ${usd0(limit)} por dia.`
      : L.snap && form.date.value >= L.snap.taken_at.slice(0, 10) && amount > L.available + 0.005 ? `Mais do que o disponível (${usd(L.available)}).` : ''
  }
  sheet.querySelector('[data-close]').addEventListener('click', closeSheet)
  sheet.querySelector('[data-max]')?.addEventListener('click', () => { form.amount.value = cap1().toFixed(2).replace('.', ','); calc() })
  // Payoneer ou Pix, Inter ou Nubank
  sheet.querySelectorAll('[data-pick]').forEach(g => g.addEventListener('click', ev => {
    const b = ev.target.closest('[data-v]')
    if (!b) return
    g.querySelectorAll('[data-v]').forEach(x => x.setAttribute('aria-pressed', x === b))
    g.style.setProperty('--i', [...g.querySelectorAll('[data-v]')].indexOf(b))
    form[g.dataset.pick].value = b.dataset.v
    if (g.dataset.pick === 'method') sheet.querySelector('#w-rate-lbl').textContent = b.dataset.v === 'pix' ? 'Cotação do Pix' : 'Dólar no Payoneer'
    calc()
  }))
  form.addEventListener('input', calc)
  form.date.addEventListener('change', calc)
  calc()
  form.addEventListener('submit', async ev => {
    ev.preventDefault()
    const amount = num(form.amount.value)
    const rate = num(form.rate.value)
    if (amount < 9) return toast('O saque mínimo é US$ 9.')
    if (!rate) return toast('Coloque a cotação do dólar.')
    const date = form.date.value || today()
    const btn = form.querySelector('[type=submit]')
    if (btn.disabled) return
    btn.disabled = true
    const row = { amount_usd: amount, rate_brl: rate, date, method: form.method.value, bank: form.bank.value }
    let { error } = await sb.from('withdrawals').insert(row)
    // banco ainda sem as colunas novas (migração 004): salva sem a forma e o banco
    if (error && /method|bank/.test(error.message)) ({ error } = await sb.from('withdrawals').insert({ amount_usd: amount, rate_brl: rate, date }))
    if (error) { btn.disabled = false; return toast('Erro ao registrar: ' + error.message) }
    state.wmonth = date.slice(0, 7)   // a lista mostra o mês do saque que acabou de entrar
    state.rtab = 'saldo'
    checkmark(btn)
    setTimeout(() => { closeSheet(); toast('Saque registrado'); reload('rewards') }, still() ? 0 : 700)
  })
  sheet.showModal()
  document.activeElement?.blur()
}

// Relatório do mês: só os rendimentos, em reais (para o contador fazer o DAS)
function reportData(wds) {
  const months = [...new Set(wds.map(w => w.date?.slice(0, 7)).filter(Boolean))].sort()
  if (!months.length) return null
  if (!months.includes(state.wmonth)) state.wmonth = months.at(-1)
  const ws = wds.filter(w => w.date?.startsWith(state.wmonth)).sort((a, b) => a.date.localeCompare(b.date))
  const total = ws.reduce((a, w) => a + got(w), 0)
  const text = `Olá, segue o relatório atualizado do mês.\n📊 Rendimentos de ${monthWord(state.wmonth)}: ${brl(total)}`
  return { ym: state.wmonth, months, i: months.indexOf(state.wmonth), ws, total, text }
}

function openReport() {
  const { text, ym } = reportData(state.data.withdrawals)
  sheet.innerHTML = `
    <div class="sheet-body">
      <div class="sheet-head"><span></span><strong>Relatório de ${esc(monthWord(ym))}</strong><button type="button" class="link" data-close>OK</button></div>
      <p class="muted small" style="text-align:center">Texto pronto pra mandar no WhatsApp do contador</p>
      <pre class="wa">${esc(text)}</pre>
      <button class="btn primary" type="button" data-copy>${ic('copy')}Copiar texto</button>
    </div>`
  sheet.querySelector('[data-close]').addEventListener('click', closeSheet)
  sheet.querySelector('[data-copy]').addEventListener('click', async ev => {
    try {
      await navigator.clipboard.writeText(text)
      ev.currentTarget.innerHTML = `${ic('copy')}Copiado!`
    } catch {
      // sem acesso à área de transferência: seleciona o texto para copiar na mão
      getSelection().selectAllChildren(sheet.querySelector('.wa'))
      toast('Toque em Copiar no texto selecionado')
    }
  })
  sheet.showModal()
  document.activeElement?.blur()
}

function bindSaldo(view, ctx) {
  view.querySelectorAll('[data-wmonth]').forEach(b => b.addEventListener('click', () => {
    const r = reportData(state.data.withdrawals)
    state.wmonth = r.months[r.i + Number(b.dataset.wmonth)]
    view.innerHTML = saldoPanel(ctx); bindSaldo(view, ctx)
  }))
  view.querySelector('[data-report]')?.addEventListener('click', openReport)
  view.querySelectorAll('[data-withdrawal]').forEach(b => b.addEventListener('click', async () => {
    if (!confirm('Excluir este saque?')) return
    const { error } = await sb.from('withdrawals').delete().eq('id', b.dataset.withdrawal)
    if (error) return toast('Erro ao excluir: ' + error.message)
    toast('Saque excluído')
    reload('rewards')
  }))
}

function missoesPanel({ L, rate }) {
  const days = weekDays(L.current)
  const minutesByDay = Object.fromEntries(days.map(d => [d, 0]))
  for (const l of L.weekLives) if (l.date in minutesByDay) minutesByDay[l.date] += Number(l.duration_min) || 0
  const valid = days.filter(d => minutesByDay[d] >= 25).length
  const snapThisWeek = L.snap && (L.snap.week_start || '') === L.current ? L.snap : null
  const last = state.data.lives[0]
  const lp = last ? livePct(last.duration_min, last.new_followers) : 0
  const letters = days.map(d => new Date(`${d}T12:00`).toLocaleDateString('pt-BR', { weekday: 'narrow' }).toUpperCase())
  const ld = snapThisWeek?.league_days ?? 0
  const wp = L.snap ? L.upcoming.pct : 0, t = today()
  const mission = (icon, title, sub, val, done, body = '') => `<div class="hm-card hw-mi"><div class="hw-mh"><span class="hm-i">${ic(icon)}</span><span><b>${title}</b><small>${sub}</small></span><em class="${done ? '' : 'z'}">${val}</em></div>${body}</div>`
  return `
    <div class="hs-b">${hsH(`Semana de ${+days[0].slice(8)}${days[0].slice(5, 7) === days[6].slice(5, 7) ? '' : ` de ${monShort(new Date(`${days[0]}T12:00`))}`} a ${+days[6].slice(8)} de ${monShort(new Date(`${days[6]}T12:00`))}`, L.snap ? (L.upcoming.fromPrint ? `print de ${shortDate(L.snap.taken_at)}` : 'estimativa') : '')}<div class="hm-card hw-m">
      <b class="hw-big">${L.snap ? esc(usd(L.upcoming.usd)) : '—'}</b><p class="hw-sub">${L.snap ? `${esc(int(L.upcoming.gems))} diamantes na semana` : 'Mande o print de Upcoming rewards'}</p>
      <div class="hw-pc" role="img" aria-label="${esc(pct(wp))} de 13%">${Array.from({ length: 13 }, (_, i) => `<i class="${wp >= i + 1 ? 'on' : wp > i ? 'half' : ''}" style="--i:${i}"></i>`).join('')}</div>
      <div class="hw-pl"><span>semanal de <b>${L.snap ? esc(pct(wp)) : '—'}</b></span><span>o máximo é 13%</span></div>
    </div></div>
    <div class="hs-b">${hsH('Missões da semana')}
      ${mission('live', 'Dias válidos', 'live de 25 min ou mais; 2 dias já dão 8%', `+${daysPct(valid)}%`, valid, `<div class="hw-7">${days.map((d, k) => `<i class="${minutesByDay[d] >= 25 ? 'on' : ''} ${d === t ? 'now' : ''}" title="${d}">${letters[k]}</i>`).join('')}</div>`)}
      ${mission('trophy', `Manter a liga ${esc(L.snap?.league || 'A1')}`, snapThisWeek ? (snapThisWeek.league_days != null ? 'toque para corrigir os dias; superar a liga dá 3%' : 'toque no último dia mantido; superar a liga dá 3%') : 'atualiza com o print de domingo', snapThisWeek?.league_days != null ? '+1%' : '—', snapThisWeek?.league_days != null, `<div class="hw-7">${[1, 2, 3, 4, 5, 6, 7].map(d => `<button type="button" data-mld="${d}" class="${d <= ld ? 'on' : ''}" aria-label="${d} de 7 dias" ${snapThisWeek ? '' : 'disabled'}>${d}</button>`).join('')}</div>`)}
      ${mission('heart', 'Fãs ativos', '10 fãs dão 1%, 25 dão 1,5% e 100 dão 2%', snapThisWeek?.fans_done ? 'feita' : '—', snapThisWeek?.fans_done)}
    </div>
    ${last ? `<div class="hs-b">${hsH('Sua última live', shortDate(`${last.date}T12:00`))}<div class="hm-card hw-mi">
      <div class="hw-mh"><span class="hm-i">${ic('usd')}</span><span><b>Ficou com ${lp}%</b><small>de no máximo 40% por live</small></span></div>
      <ul class="hw-st">${[
        ['5 min ou mais', '30%', last.duration_min >= 5],
        ['10 min ou mais', '35%', last.duration_min >= 10],
        ['25 min ou mais', '38%', last.duration_min >= 25],
        [`5 seguidores novos (fez ${int(last.new_followers ?? 0)})`, '+2%', (last.new_followers ?? 0) >= 5],
      ].map(([what, p, done]) => `<li class="${done ? 'ok' : ''}"><i>${done ? CHECK : ''}</i><span>${esc(what)}</span><b>${p}</b></li>`).join('')}</ul>
      ${last.diamonds ? `<p class="hw-sum"><span>${esc(int(last.diamonds))} diamantes × ${lp}%</span><b>${esc(usd(last.diamonds * 0.01 * lp / 100))}</b></p>` : ''}
    </div></div>` : ''}
    <div class="hs-b">${hsH('Simulador')}<div class="hm-card hw-m hw-sim">
      <label for="sim-gems">Se a próxima live fizer estes diamantes</label>
      <input id="sim-gems" type="text" inputmode="numeric" autocomplete="off" value="80.000">
      <input id="sim-range" type="range" min="0" max="300000" step="5000" value="80000" aria-label="Diamantes da próxima live">
      <dl class="hw-kv"><div><dt>na live</dt><dd id="sim-live"></dd></div><div><dt>no semanal</dt><dd id="sim-week"></dd></div><div><dt>em reais</dt><dd id="sim-brl">—</dd></div></dl>
    </div></div>`
}

function bindMissoes(view, { L, rate }) {
  view.querySelectorAll('[data-mld]').forEach(b => b.addEventListener('click', async () => {
    const d = Number(b.dataset.mld)
    const days = L.snap.league_days === d ? d - 1 : d
    const { error } = await sb.from('reward_snapshots').update({ league_days: days }).eq('id', L.snap.id)
    if (error) return toast('Erro ao salvar: ' + error.message)
    reload('rewards')
  }))
  const box = view.querySelector('#sim-gems'), range = view.querySelector('#sim-range')
  const calc = gems => {
    const live = gems * 0.01 * 0.4
    const week = gems * 0.01 * (L.upcoming?.pct || 0) / 100
    range.style.setProperty('--f', `${Math.min(gems / 3e5, 1) * 100}%`)
    view.querySelector('#sim-live').textContent = usd0(Math.round(live))
    view.querySelector('#sim-week').textContent = usd0(Math.round(week))
    if (rate) view.querySelector('#sim-brl').textContent = brl0((live + week) * rate)
  }
  box.addEventListener('input', () => { const g = Math.min(Number(box.value.replace(/\D/g, '')) || 0, 99999999); box.value = g ? int(g) : ''; range.value = g; calc(g) })
  range.addEventListener('input', () => { box.value = int(range.value); calc(+range.value) })
  calc(80000)
}

// Limite deste mês, pelas regras: sai do ganho do mês passado na tabela do TikTok.
// O ganho do mês passado vem das lives e semanais registrados ou do resumo do mês, o que for maior.
// Sem nenhum dado do mês passado, usa o último limite salvo.
function currentLimit() {
  const prev = prevYm(today().slice(0, 7))
  const earned = Math.max(monthEarned(state.data, prev), Number(summaryOf(prev)?.rewards_usd) || 0)
  return earned > 0 ? { usd: limitFor(earned).tier[1], earned, auto: true } : { usd: Number(state.data.settings?.daily_limit_usd) || 100, earned: 0, auto: false }
}

function limitePanel() {
  const month = today().slice(0, 7)
  const earned = monthEarned(state.data, month)
  const { tier, next } = limitFor(earned)
  const lim = currentLimit()
  const current = lim.usd
  const prevName = monthWord(prevYm(month))
  const nextName = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 1).toLocaleDateString('pt-BR', { month: 'long' })
  const progress = next ? earned / next[0] : 1
  const at = LIMIT_TIERS.indexOf(tier), near = LIMIT_TIERS.slice(Math.max(at - 1, 0), at + 4).reverse()
  const line = ([min, l]) => `<div class="${min === tier[0] ? 'me' : ''}"><span>${esc(usd0(min))}${min === tier[0] ? '<small>você está aqui</small>' : ''}</span><b>${esc(usd0(l))}</b></div>`
  const rest = LIMIT_TIERS.filter(x => !near.includes(x)).reverse()
  return `
    <div class="hs-b">${hsH('Quanto dá para sacar por dia')}<div class="hw-lm">
      <div class="hm-card"><small>agora, em ${esc(monthWord(month))}</small><b>${esc(usd0(current))}</b><span>${lim.auto ? `${esc(prevName)}: ${esc(usdK(lim.earned))}` : 'último limite salvo'}</span></div>
      <div class="hm-card ${tier[1] > current ? 'up' : tier[1] < current ? 'dn' : ''}"><small>em ${esc(nextName)}</small><b>${esc(usd0(tier[1]))}</b><span>${tier[1] > current ? 'vai subir' : tier[1] < current ? 'por enquanto, menor' : 'fica igual'}</span></div>
    </div></div>
    <div class="hs-b">${hsH(next ? `Rumo a ${usd0(next[1])} por dia` : 'Você está no limite mais alto', next ? `${int(Math.floor(progress * 100))}%` : '')}<div class="hm-card hw-m">
      <b class="hw-big">${esc(usd(earned))}</b><p class="hw-sub">ganho de ${esc(monthWord(month))} até agora${next ? `; a próxima faixa começa em ${esc(usd0(next[0]))}` : ''}</p>
      <div class="hw-pr"><i style="width:${(Math.min(Math.max(progress, 0), 1) * 100).toFixed(1)}%"></i></div>
      ${next ? `<p class="hw-sub" style="margin-top:12px">Faltam <b>${esc(usd(next[0] - earned))}</b> este mês para o limite de ${esc(nextName)} subir. Contam as lives registradas e os semanais que já caíram.</p>` : ''}
    </div></div>
    <div class="hs-b">${hsH('Tabela do TikTok')}<div class="hm-card hw-tr"><div class="hd"><span>ganho no mês</span><span>limite no mês seguinte</span></div>${near.map(line).join('')}</div>
      <details class="hm-card hl-wk hw-rl" style="margin-top:10px"><summary><span class="hm-i">${ic('shield')}</span><span><b>Ver as outras faixas</b></span><span></span>${ic('chev')}</summary><div class="hw-tb">${rest.map(([min, l]) => `<div><span>${esc(usd0(min))}</span><b>${esc(usd0(l))}</b></div>`).join('')}</div></details></div>`
}

function regrasPanel() {
  const rule = (icon, title, rows, note = '', open = false) => `<details class="hm-card hl-wk hw-rl" ${open ? 'open' : ''}><summary><span class="hm-i">${ic(icon)}</span><span><b>${title[0]}</b></span><strong>${title[1]}</strong>${ic('chev')}</summary><div class="hw-tb">${rows.map(([a, b, tone]) => `<div><span>${a}</span><b class="${tone || ''}">${b}</b></div>`).join('')}${note ? `<p>${note}</p>` : ''}</div></details>`
  return `
    <div class="hs-b">${hsH('Como vira dinheiro')}<div class="hm-card hw-eq"><b class="t">250 diamantes = US$ 1</b><p class="hw-sub">Cada diamante vale US$ 0,01 e você fica com a sua parte, que chega a 40% por live. Uma live de 104.000 diamantes dá US$ 416.</p></div></div>
    <div class="hs-b">${hsH('Regras do TikTok', 'toque para abrir')}
      ${rule('live', ['Por live', 'até 40%'], [['Menos de 5 min', '20%'], ['5 min ou mais', '30%'], ['10 min ou mais', '35%'], ['25 min ou mais', '38%'], ['5 seguidores novos', '+2%']], '', true)}
      ${rule('cal', ['Por semana', 'até 13%'], [['1 dia válido (25 min ou mais)', '6%'], ['2 dias válidos ou mais', '8%'], ['10 fãs ativos', '+1%'], ['25 fãs ativos', '+1,5%'], ['100 fãs ativos', '+2%'], ['Manter a liga (A1 a A3)', '+1%'], ['Superar a melhor liga', '+3%']], 'A semana vai de segunda a domingo e vira na segunda à 1h. O semanal cai no saldo nessa hora.')}
      ${rule('trophy', ['Liga', 'por dia'], [['Top 1% no fechamento do dia', '+3', 'p'], ['Top 10%', '+2', 'p'], ['Top 20%', '+1', 'p'], ['Top 60%', '0'], ['Abaixo disso ou sem live', '−1', 'n']], 'Com +4 fragmentos você sobe de liga e com −4 cai. Cada escudo bloqueia uma perda, até 10. O Guardião pode forjar fragmentos (3 chances por semana) e mandar 1 escudo por semana. A posição muda o dia todo: vale a do fechamento.')}
      ${rule('bank', ['Saque', 'taxa US$ 3'], [['Mínimo', 'US$ 9'], ['Taxa por saque, Payoneer ou Pix', 'US$ 3'], ['Pix', 'até US$ 2.500 por saque'], ['Payoneer', 'até o limite do dia']])}
    </div>`
}

// ---------- Prints ----------

// Domingo a partir das 18h, se ainda não chegou o print de Upcoming rewards do dia
function updateDue() {
  const now = new Date()
  const snap = state.data.snapshots?.[0]
  const sentToday = snap && new Date(snap.taken_at).toDateString() === now.toDateString()
  const due = now.getDay() === 0 && now.getHours() >= 18 && !sentToday
  document.querySelectorAll('#prints .due, [data-prints] .due').forEach(dot => { dot.hidden = !due })
  return due
}

function openPrints() {
  const due = updateDue()
  sheet.innerHTML = `
    <div class="sheet-body prints-sheet">
      <div class="sheet-head"><span></span><strong>Mandar prints</strong><button type="button" class="link" data-close>Fechar</button></div>
      ${due ? '<i class="pill">domingo: falta o semanal</i>' : ''}
      <label class="btn primary file-btn" for="prints-files">Escolher prints</label>
      <input id="prints-files" type="file" accept="image/*" multiple hidden>
      <p class="muted small">Pode escolher prints de tipos diferentes juntos: o app reconhece cada um sozinho.</p>
      <span class="muted small" id="prints-status" role="status"></span>
      <div id="prints-result"></div>
      <ol class="routine">
        <li><b>Depois de cada live</b><span>3 prints da análise da live: Viewership, Engagement e Rewards.</span><em>registra a live</em></li>
        <li><b>Toda semana e no fim do mês</b><span>LIVE Analytics → Overview (Custom, o mês inteiro): Key metrics e Viewer insights.</span><em>resumo e público do mês</em></li>
        <li><b>Domingo à noite</b><span>1 print: Content rewards → Upcoming rewards (a tela das missões).</span><em>atualiza saldo, semanal e liga</em></li>
        <li><b>Quando sacar</b><span>Sem print: Recompensas → Saldo → Registrar saque.</span><em>registra o saque</em></li>
      </ol>
    </div>`
  sheet.querySelector('[data-close]').addEventListener('click', closeSheet)
  const input = sheet.querySelector('#prints-files')
  const pick = sheet.querySelector('.file-btn')
  const status = sheet.querySelector('#prints-status')
  const result = sheet.querySelector('#prints-result')
  input.addEventListener('change', async () => {
    if (!input.files.length) return
    pick.classList.add('busy')
    result.innerHTML = ''
    try {
      const texts = await readEach([...input.files], msg => { status.textContent = msg })
      const weekly = texts.filter(isWeeklyPrint)
      const monthly = texts.filter(t => !isWeeklyPrint(t) && isMonthPrint(t))
      const live = texts.filter(t => !isWeeklyPrint(t) && !isMonthPrint(t)).join('\n')
      const liveData = live.trim() ? parseTikTok(live) : {}
      const liveFields = Object.keys(liveData).length
      status.textContent = ''
      if (weekly.length) showWeekly(result, weekly)
      if (monthly.length) showMonth(result, monthly)
      if (liveFields) {
        result.insertAdjacentHTML('beforeend', `
          <div class="card"><div class="row"><b>Live${liveData.date ? ` de ${esc(shortDate(`${liveData.date}T12:00`))}` : ''}</b><span class="muted">${liveFields} campos lidos</span></div>
          <button class="btn primary" type="button" data-open-live>Conferir e salvar a live</button></div>`)
        result.querySelector('[data-open-live]').addEventListener('click', () => {
          sheet.close()
          openForm('lives', null, live)
        })
      }
      if (!weekly.length && !monthly.length && !liveFields) status.textContent = 'Não reconheci esses prints. Use os da análise da live ou o de Upcoming rewards.'
    } catch (err) {
      status.textContent = err.message || 'Não consegui ler os prints.'
    } finally {
      pick.classList.remove('busy')
      input.value = ''
    }
  })
  sheet.showModal()
  document.activeElement?.blur()
}

// Resumo do mês (Key metrics e Viewer insights do período inteiro): confere e salva no mês escolhido
const MONTH_FIELDS = [
  ['diamonds', 'Diamantes'], ['rewards_usd', 'Recompensas (US$)'], ['duration_min', 'Duração (min)'], ['views', 'Visualizações'],
  ['unique_viewers', 'Espectadores únicos'], ['active_viewers', 'Espectadores ativos'], ['avg_watch_sec', 'Tempo médio (s)'],
  ['peak_viewers', 'Pico simultâneo'], ['avg_viewers', 'Média simultânea'], ['gifters', 'Presenteadores'],
  ['new_followers', 'Novos seguidores'], ['comments', 'Comentários'], ['shares', 'Compartilhamentos'], ['likes', 'Curtidas'],
  ['video_joined', 'Vieram dos vídeos'],
]
// países de vários prints (a tela rola): o mais novo vale; "Outros" sempre por último
function mergeCountries(a = [], b = [], sameBatch = false) {
  // entre prints da mesma vez, junta (a tela rola); um print novo que já tem "Outros" é a lista inteira e substitui a salva
  const m = new Map(!sameBatch && b.some(([k]) => k === 'Others') ? [] : a)
  for (const [k, v] of b) m.set(k, v)
  return [...m].sort((x, y) => (x[0] === 'Others') - (y[0] === 'Others') || y[1] - x[1])
}
const AGE_ORDER = ['13-17', '18-24', '25-34', '35-44', '45-54', '55+']

function showMonth(result, texts) {   // `doubts`: campos que a leitura não garantiu
  const { month: read, mixed, doubts = [], ...data } = mergeMonth(texts.map(t => parseMonth(t)))
  // prints de dois meses juntos dariam um resumo misturado
  if (mixed) return result.insertAdjacentHTML('beforeend', `<div class="card"><h3>Resumo do mês</h3><p class="small neg">Esses prints são de meses diferentes (${esc(mixed.map(monthWord).join(' e '))}). Mande um mês de cada vez.</p></div>`)
  // prints de público não têm data: sem o topo do Overview ou o gráfico do mês junto, vão para o mês atual
  const month = read || today().slice(0, 7)
  const dm = d => `${d.slice(8)}/${d.slice(5, 7)}`
  const period = data.period ? `${dm(data.period[0])} a ${dm(data.period[1])}` : null
  const spans = data.period && data.period[0].slice(0, 7) !== data.period[1].slice(0, 7)
  const got = MONTH_FIELDS.filter(([k]) => data[k] != null)
  // com os prints do Key metrics, mostra todos os campos: o que não foi lido aparece vazio e marcado, para preencher
  const metrics = got.length >= 5 ? MONTH_FIELDS : got
  const lost = metrics.filter(([k]) => data[k] == null)
  const unsure = metrics.filter(([k]) => doubts.includes(k))
  const pair = (a, b) => `${data[a]}% · ${data[b]}%`
  const aud = [
    data.video_followers_pct != null && ['Seguidores de vídeos · dos vídeos', pair('video_followers_pct', 'video_new_pct'), 'video_followers_pct'],
    data.female_pct != null && ['Mulheres · homens', pair('female_pct', 'male_pct'), 'female_pct'],
    data.ages && ['Idade', AGE_ORDER.filter(k => data.ages[k] != null).map(k => `${k.replace('-', '–')}: ${data.ages[k]}%`).join(' · '), 'ages'],
    data.countries && ['Países', mergeCountries([], data.countries).map(([k, v]) => `${COUNTRY[k]?.[1] || k} ${v}%`).join(' · '), 'countries'],
  ].filter(Boolean)
  result.insertAdjacentHTML('beforeend', `
    <form class="card" id="m-form"><h3>Resumo do mês</h3>
      <label class="field" for="m-month"><span>Mês</span><input id="m-month" name="month" type="month" value="${month}" required></label>
      <div class="row"><span>Período do print</span><b>${period ? esc(period) : 'não li o período'}</b></div>
      ${spans ? '<p class="small neg">O período pega mais de um mês: no TikTok, escolha em Custom do dia 1 ao último dia do mês.</p>' : ''}
      ${!period ? '<p class="small muted">Mande junto o print do topo do Overview (onde aparece "Custom · Oct 1 - Oct 29") pra o app saber o período.</p>' : ''}
      ${metrics.length ? `<div class="fields" style="box-shadow:none;padding:0">${metrics.map(([k, l]) => `<label class="field half auto ${lost.some(x => x[0] === k) || doubts.includes(k) ? 'm-check' : ''}" for="m-${k}"><span>${esc(l)}${k === 'avg_watch_sec' && data[k] >= 60 ? ` = ${watchTime(data[k])}` : ''}</span><input id="m-${k}" name="${k}" type="text" inputmode="decimal" value="${data[k] == null ? '' : esc(int(data[k]))}" placeholder="não li"></label>`).join('')}</div>
      ${lost.length || unsure.length ? `<p class="small neg m-warn">Confira no print os campos marcados: ${esc([lost.length && `não li ${lost.map(([, l]) => l.replace(' (US$)', '').toLowerCase()).join(', ')}`, unsure.length && `fiquei em dúvida em ${unsure.map(([, l]) => l.replace(' (US$)', '').toLowerCase()).join(', ')}`].filter(Boolean).join('; '))}.</p>` : '<p class="muted small">O TikTok arredonda o mês (2.6M, 4.1K). Se algo não bater com o print, corrija aqui.</p>'}` : ''}
      ${(() => {
        // trava: diamantes do resumo muito longe das lives já registradas no mês = provável erro de leitura
        const liveGems = sumOf((state.data.lives || []).filter(l => l.date?.startsWith(month) && (!data.period || l.date <= data.period[1])), 'diamonds')
        if (!data.diamonds || !liveGems || (data.diamonds <= liveGems * 1.6 && data.diamonds >= liveGems * 0.6)) return ''
        return `<p class="small neg m-warn">Confira os diamantes: o print diz <b>${esc(compact(data.diamonds))}</b>, mas as lives que você registrou em ${esc(monthWord(month))} somam <b>${esc(compact(liveGems))}</b>. Se a leitura errou, corrija o número acima antes de salvar.</p>`
      })()}
      ${aud.map(([l, v, k]) => `<div class="m-aud ${doubts.includes(k) ? 'm-check' : ''}"><span>${esc(l)}</span><b>${esc(v)}</b>${doubts.includes(k) ? '<small class="neg">Não fecha 100%: mande esse print de novo.</small>' : ''}</div>`).join('')}
      <button class="btn primary" type="submit">Salvar resumo</button></form>`)
  const form = result.querySelector('#m-form')
  form.addEventListener('submit', async ev => {
    ev.preventDefault()
    const btn = form.querySelector('[type=submit]')
    if (btn.disabled) return
    btn.disabled = true
    for (const [k] of metrics) { const v = num(form[k].value); if (v) data[k] = v; else delete data[k] }
    const ym = form.month.value
    // junta com o que já tinha do mês (ex.: números num dia, público no outro); o print novo substitui o antigo
    const before = summaryOf(ym) || {}
    const merged = { ...before, ...data, ...(data.ages ? { ages: { ...before.ages, ...data.ages } } : {}), ...(data.countries ? { countries: mergeCountries(before.countries, data.countries) } : {}) }
    const { error } = await sb.from('month_summaries').upsert({ month: ym, data: merged, updated_at: new Date().toISOString() }, { onConflict: 'user_id,month' })
    if (error) {
      btn.disabled = false
      return result.insertAdjacentHTML('beforeend', `<p class="small neg">Não salvou: ${esc(/month_summaries/.test(error.message) ? 'falta criar a tabela no Supabase (migração 005).' : error.message)}</p>`)
    }
    closeSheet()
    toast(`Resumo de ${monthWord(ym)} salvo`)
    reload()
  })
}

function showWeekly(result, texts) {
  // vários prints da mesma tela (rolada) se completam
  const data = Object.assign({}, ...texts.map(t => Object.fromEntries(Object.entries(parseWeekly(t)).filter(([, v]) => v != null))))
  data.week_start ??= weekStartOf()
  // a leitura não achou a porcentagem: completa com a do último print da mesma semana (dá pra corrigir abaixo)
  if (data.weekly_pct == null) {
    const prev = (state.data.snapshots || []).find(s => s.week_start === data.week_start && Number(s.weekly_pct))
    if (prev) data.weekly_pct = Number(prev.weekly_pct)
    if (data.weekly_pct && data.upcoming_usd && !data.week_diamonds) data.week_diamonds = Math.round(data.upcoming_usd / (data.weekly_pct / 100) / 0.01 / 100) * 100
  }
  const rows = [
    ['Disponível para sacar', data.available_usd != null ? usd(data.available_usd) : null],
    ['A receber da semana', data.upcoming_usd != null ? usd(data.upcoming_usd) : null],
    ['Semana', shortDate(`${data.week_start}T12:00`) + ' a ' + shortDate(new Date(weekEndOf(data.week_start) - 2 * 3600e3))],

    ['Liga', data.league || null],
    ['Dias válidos', data.valid_days_done ? 'concluída' : null],
    ['Fãs ativos', data.fans_done ? 'concluída' : null],
  ].filter(([, v]) => v)
  result.insertAdjacentHTML('beforeend', `
    <div class="card"><h3>Upcoming rewards</h3>
      ${rows.map(([k, v]) => `<div class="row"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}
      <div class="grid">
        <label class="field" for="wk-gems"><span>Diamantes da semana</span><input id="wk-gems" type="text" inputmode="numeric" value="${data.week_diamonds ? esc(int(data.week_diamonds)) : ''}" placeholder="356.900"></label>
        <label class="field" for="wk-pct"><span>Semanal (%)</span><input id="wk-pct" type="text" inputmode="decimal" value="${data.weekly_pct != null ? esc(String(data.weekly_pct).replace('.', ',')) : ''}" placeholder="11"></label>
      </div>
      ${data.weekly_pct == null ? '<p class="small neg">Não consegui ler a porcentagem: confira no print e coloque acima.</p>' : ''}
      <div class="row"><span>Dias mantidos na liga</span><b class="muted small">${data.league_days != null ? 'lido do print' : 'toque para marcar'}</b></div>
      <div class="days">${[1, 2, 3, 4, 5, 6, 7].map(d => `<button type="button" data-ld="${d}" aria-label="${d} de 7 dias">${d}</button>`).join('')}</div>
      ${data.available_usd == null ? '<p class="muted small">Não achei o saldo disponível nesse print.</p>' : ''}
      <details class="raw-box"><summary class="muted small">Ver texto lido</summary><pre>${esc(texts.join('\n=====\n'))}</pre></details>
      <button class="btn primary" type="button" data-save-week ${data.available_usd == null ? 'disabled' : ''}>Salvar semana</button></div>`)
  // dias mantidos: vem da leitura, mas dá para corrigir tocando nas bolinhas
  const paint = () => result.querySelectorAll('[data-ld]').forEach(b => {
    const on = Number(b.dataset.ld) <= (data.league_days ?? 0)
    b.classList.toggle('on', on)
  })
  result.querySelectorAll('[data-ld]').forEach(b => b.addEventListener('click', () => {
    const d = Number(b.dataset.ld)
    data.league_days = data.league_days === d ? d - 1 : d
    paint()
  }))
  paint()
  result.querySelector('[data-save-week]').addEventListener('click', async ev => {
    const g = num(result.querySelector('#wk-gems').value), p = num(result.querySelector('#wk-pct').value)
    if (p && (p < 6 || p > 13)) return toast('O semanal vai de 6% a 13%')
    data.week_diamonds = g || null
    data.weekly_pct = p || null
    if (data.weekly_pct && !data.week_diamonds && data.upcoming_usd) data.week_diamonds = Math.round(data.upcoming_usd / (data.weekly_pct / 100) / 0.01 / 100) * 100
    ev.target.disabled = true
    const { error } = await sb.from('reward_snapshots').insert(data)
    if (error) {
      ev.target.disabled = false
      // o aviso comum fica atrás da janela aberta: mostra o erro dentro dela
      return result.insertAdjacentHTML('beforeend', `<p class="small neg">Não salvou: ${esc(error.message)}</p>`)
    }
    closeSheet()
    toast('Semana atualizada')
    if (state.tab === 'rewards') reload('rewards')
    else updateDue()
  })
}

// ---------- Início da sessão ----------

let signedIn = null
sb.auth.onAuthStateChange((_event, session) => {
  const now = !!session
  if (now === signedIn) return
  signedIn = now
  state.data = {}
  now ? renderShell() : renderLogin()
})

// Sem zoom: o iPhone ignora o "user-scalable=no" da página, então o gesto de pinça é cancelado aqui
for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(ev, e => e.preventDefault(), { passive: false })
document.addEventListener('touchmove', e => { if (e.touches.length > 1) e.preventDefault() }, { passive: false })

// ---------- Atualização automática ----------

// O GitHub Pages deixa o iPhone guardar a página por 10 minutos. Ao abrir ou voltar para o app,
// pergunta ao servidor (sem cache) qual é a versão publicada e, se mudou, abre a nova na hora.
const VERSION = '__V__'   // trocado pelo commit na publicação

async function checkUpdate() {
  if (VERSION === '__' + 'V__') return   // rodando localmente, sem versão
  if (sheet.open) return                 // não recarrega com um cadastro aberto (ex.: voltando da galeria de fotos)
  try {
    const html = await (await fetch(`./?check=${Date.now()}`, { cache: 'no-store' })).text()
    const latest = html.match(/app\.js\?v=(\w+)/)?.[1]
    if (latest && latest !== VERSION) {
      try { sessionStorage.setItem('updated', '1') } catch {}
      location.replace(`./?v=${latest}`)
    }
  } catch {
    // sem internet: segue com a versão atual
  }
}

checkUpdate()
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return
  checkUpdate()
  if (signedIn && !sheet.open) reload()   // dados frescos ao voltar para o app
})
try {
  if (sessionStorage.getItem('updated')) { sessionStorage.removeItem('updated'); setTimeout(() => toast('App atualizado'), 600) }
} catch {}
