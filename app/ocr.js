// Lê os prints do TikTok no próprio aparelho com o Tesseract (gratuito, sem enviar as imagens para fora).
// O Tesseract (~10 MB com o idioma) só é baixado na primeira vez que alguém escolhe um print.

const TESSERACT_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js'
let workerPromise = null

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (window.Tesseract) return resolve()
    const s = document.createElement('script')
    s.src = src
    s.onload = resolve
    s.onerror = () => reject(new Error('Não foi possível baixar o leitor de prints. Verifique a internet.'))
    document.head.append(s)
  })
}

function getWorker() {
  workerPromise ??= loadScript(TESSERACT_URL)
    .then(() => window.Tesseract.createWorker('eng'))
    .catch(err => { workerPromise = null; throw err })
  return workerPromise
}

// Amplia, passa para tons de cinza e estica o contraste por faixas: o cabeçalho do print
// fica escurecido atrás da janela "Key metrics" e, sem isso, a leitura pula essa parte.
async function prepare(file) {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(2, 2400 / bitmap.width)
  const w = Math.round(bitmap.width * scale)
  const h = Math.round(bitmap.height * scale)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.drawImage(bitmap, 0, 0, w, h)
  const img = ctx.getImageData(0, 0, w, h)
  const px = img.data
  const color = new Uint8ClampedArray(px)
  const gray = new Uint8ClampedArray(w * h)
  for (let i = 0; i < w * h; i++) gray[i] = px[i * 4] * 0.299 + px[i * 4 + 1] * 0.587 + px[i * 4 + 2] * 0.114

  // Faixas de linhas escuras ou claras, cada uma com o próprio contraste
  const rowDark = y => {
    let sum = 0
    for (let x = 0; x < w; x += 4) sum += gray[y * w + x]
    return sum / Math.ceil(w / 4) < 175
  }
  let start = 0
  let dark = rowDark(0)
  const stretch = (y0, y1) => {
    const hist = new Uint32Array(256)
    for (let i = y0 * w; i < y1 * w; i++) hist[gray[i]]++
    const total = (y1 - y0) * w
    let lo = 0, hi = 255, acc = 0
    while (lo < 255 && (acc += hist[lo]) < total * 0.01) lo++
    acc = 0
    while (hi > 0 && (acc += hist[hi]) < total * 0.01) hi--
    const range = Math.max(hi - lo, 1)
    for (let i = y0 * w; i < y1 * w; i++) gray[i] = ((gray[i] - lo) * 255) / range
  }
  for (let y = 1; y <= h; y++) {
    const d = y < h ? rowDark(y) : !dark
    if (d !== dark && (y - start > 20 || y === h)) { stretch(start, y); start = y; dark = d }
  }
  for (let i = 0; i < w * h; i++) { px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = gray[i] }
  ctx.putImageData(img, 0, 0)
  return { canvas, color, w }
}

// Na tela "Upcoming rewards", os dias em que a liga foi mantida são bolinhas laranjas entre
// "Maintain League A1 for 7 days" e "Day 1 … Day 7". Contamos as manchas laranjas nessa faixa.
function countOrangeDots(color, w, y0, y1) {
  const h = y1 - y0
  if (h <= 0) return 0
  const on = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = ((y0 + y) * w + x) * 4
      const r = color[i], g = color[i + 1], b = color[i + 2]
      on[y * w + x] = r > 200 && g > 100 && g < 200 && b < 110 && r - b > 120 ? 1 : 0
    }
  }
  const seen = new Uint8Array(w * h)
  let dots = 0
  for (let start = 0; start < w * h; start++) {
    if (!on[start] || seen[start]) continue
    let size = 0, minX = w, maxX = 0
    const stack = [start]
    seen[start] = 1
    while (stack.length) {
      const i = stack.pop()
      const x = i % w
      size++
      if (x < minX) minX = x; if (x > maxX) maxX = x
      for (const j of [i - 1, i + 1, i - w, i + w]) {
        if (j < 0 || j >= w * h || seen[j] || !on[j]) continue
        if ((j === i - 1 && x === 0) || (j === i + 1 && x === w - 1)) continue
        seen[j] = 1
        stack.push(j)
      }
    }
    // a bolinha tem uns 4% da largura do print; o ícone de diamante à esquerda fica de fora pela posição
    const width = maxX - minX + 1
    if (width > w * 0.025 && width < w * 0.06 && size > width * width * 0.4 && minX > w * 0.15) dots++
  }
  return dots
}

// Remonta as linhas pela posição das palavras na imagem: o Tesseract às vezes separa a coluna
// dos nomes da coluna dos valores, e no print cada nome fica na mesma altura do seu valor.
function rows(words) {
  const sorted = words
    .map(w => ({ text: w.text, x: w.bbox.x0, y0: w.bbox.y0, y1: w.bbox.y1, h: w.bbox.y1 - w.bbox.y0 }))
    .sort((a, b) => a.y0 + a.y1 - b.y0 - b.y1)
  const out = []
  for (const w of sorted) {
    // mesma linha quando as alturas se sobrepõem em boa parte: letras minúsculas ("hours")
    // e números ("2") da mesma linha não têm o mesmo centro, mas se sobrepõem
    const row = out.at(-1)
    const overlap = row ? Math.min(w.y1, row.y1) - Math.max(w.y0, row.y0) : 0
    if (row && overlap > Math.min(w.h, row.h) * 0.4) {
      row.words.push(w)
      row.y0 = Math.min(row.y0, w.y0); row.y1 = Math.max(row.y1, w.y1); row.h = row.y1 - row.y0
    } else out.push({ y0: w.y0, y1: w.y1, h: w.h, words: [w] })
  }
  return out.map(r => r.words.sort((a, b) => a.x - b.x).map(w => ({ ...w, y: (w.y0 + w.y1) / 2 })))
}

// O Tesseract engole o ponto em números como "2.1K" (sai "21K"). O ponto é uma mancha pequena,
// isolada e rente à base do número: procuramos essa mancha na imagem e devolvemos o ponto
// depois de quantos dígitos houver à esquerda dela.
// Vale também com a moeda colada ("USD7.1K" lido como "USD71K").
const NO_POINT = /^(USD|US\$)?(\d{2,})([KkMm])$/

function decimalIndex(ctx, { x0, y0, x1, y1 }) {
  const w = x1 - x0
  const h = y1 - y0
  if (w < 4 || h < 4) return -1
  const px = ctx.getImageData(x0, y0, w, h).data
  const dark = new Uint8Array(w * h)
  for (let i = 0; i < w * h; i++) dark[i] = px[i * 4] < 128 ? 1 : 0
  const seen = new Uint8Array(w * h)
  const parts = []
  for (let start = 0; start < w * h; start++) {
    if (!dark[start] || seen[start]) continue
    let minX = w, maxX = 0, minY = h, maxY = 0
    const stack = [start]
    seen[start] = 1
    while (stack.length) {
      const i = stack.pop()
      const x = i % w, y = (i / w) | 0
      if (x < minX) minX = x; if (x > maxX) maxX = x
      if (y < minY) minY = y; if (y > maxY) maxY = y
      for (const j of [i - 1, i + 1, i - w, i + w]) {
        if (j < 0 || j >= w * h || seen[j] || !dark[j]) continue
        if ((j === i - 1 && x === 0) || (j === i + 1 && x === w - 1)) continue
        seen[j] = 1
        stack.push(j)
      }
    }
    parts.push({ cx: (minX + maxX) / 2, pw: maxX - minX + 1, ph: maxY - minY + 1, bottom: maxY })
  }
  const tallest = Math.max(...parts.map(p => p.ph))
  const dot = parts.find(p => p.ph < tallest * 0.3 && p.pw < tallest * 0.35 && p.bottom > h - tallest * 0.35 && p.ph > 1)
  if (!dot) return -1
  return parts.filter(p => p.ph > tallest * 0.6 && p.cx < dot.cx).length
}

// Resumo do mês (Key metrics, Viewer insights e Viewers from videos): na tela inteira, o Tesseract tropeça nos
// números pequenos da direita ("5%" sai "59", "94%" sai "949%,", "7m54s" sai "7mS54s"). Cada valor é lido de novo
// sozinho, em dois tamanhos e só com os caracteres que podem aparecer ali; vale o que a maioria das leituras disser.
const MONTH_PRINT = /key metrics|viewer insights|viewers from videos|countries or regions/i
const VALUES = [
  { row: /^\W*(?:followers from past|joined from your|(?:13|18|25|35|45)\s?\D?\s?(?:17|24|34|44|54)\b|55\s?\+)/i, chars: '0123456789%', ok: /^(?:100|\d{1,2})%$/ },
  { row: /average watch/i, chars: '0123456789hms', ok: /^(?:\d{1,2}h)?\d{1,2}m\d{1,2}s$/ },
  { row: /estimated rewards/i, chars: 'USD0123456789.KM', ok: /^USD\d{1,3}(?:\.\d{1,2})?[KM]?$/ },
  { row: /^\W*(?:views|unique viewers|active viewers|(?:peak|average) concurrent viewers|gifters|new followers|comments|shares|likes|diamonds)\W*$/i, list: true, chars: '0123456789.KM', ok: /^\d{1,3}(?:\.\d)?[KM]?$/ },
]
const COUNTRY = { row: /[A-Z][a-z]{3,}/, chars: VALUES[0].chars, ok: VALUES[0].ok }

const bare = v => v.replace('.', '')

// menor retângulo com tinta escura dentro de uma área (o número, sem as margens)
function inkBox(ctx, x0, y0, x1, y1) {
  const w = x1 - x0, px = ctx.getImageData(x0, y0, w, y1 - y0).data
  const b = { x0: x1, y0: y1, x1: x0, y1: y0 }
  for (let i = 0; i < px.length; i += 4) {
    if (px[i] >= 128) continue
    const x = x0 + (i / 4) % w, y = y0 + ((i / 4 / w) | 0)
    if (x < b.x0) b.x0 = x; if (x + 1 > b.x1) b.x1 = x + 1
    if (y < b.y0) b.y0 = y; if (y + 1 > b.y1) b.y1 = y + 1
  }
  return b
}

// Embaixo de cada porcentagem há uma barra: a parte azul é o valor. Medir a barra não depende de ler o número.
// Devolve a porcentagem (com folga de ±1 pelas pontas arredondadas) ou null se a barra não aparece no print.
function barPct(color, W, H, y0) {
  const at = (x, y) => { const i = (y * W + x) * 4; return [color[i], color[i + 1], color[i + 2]] }
  const from = Math.round(W * 0.06), to = Math.round(W * 0.94)
  for (let y = y0; y < Math.min(H, y0 + W * 0.05); y++) {
    let first = -1, last = -1, blue = 0, filled = 0
    for (let x = from; x < to; x++) {
      const [r, g, b] = at(x, y)
      const isBlue = b > 170 && r < 90 && b - r > 110
      const isTrack = r > 205 && r < 238 && Math.abs(r - g) < 8 && Math.abs(g - b) < 8
      if (isBlue || isTrack) { if (first < 0) first = x; last = x; filled++; if (isBlue) blue++ }
    }
    const len = last - first + 1
    // a barra vai de ponta a ponta do cartão, sem buracos (as bordas suaves das letras não contam)
    if (first >= 0 && len > W * 0.8 && len < W * 0.875 && filled > len * 0.97) {
      // linha do meio da barra (as pontas são redondas): alguns pixels abaixo da primeira
      const mid = Math.min(H - 1, y + Math.round(W * 0.008))
      let b2 = 0
      for (let x = from; x < to; x++) { const [r, , b] = at(x, mid); if (b > 150 && r < 110 && b - r > 90) b2++ }
      return Math.round(Math.max(blue, b2) / (W * 0.8545) * 100)
    }
  }
  return null
}

async function rereadValues(worker, canvas, color, lines) {
  const W = canvas.width
  const main = canvas.getContext('2d', { willReadFrequently: true })
  const crop = document.createElement('canvas')
  const ctx = crop.getContext('2d')
  let countries = false, list = false
  try {
    for (const row of lines) {
      const label = row.filter(w => w.x < W * 0.6)
      const name = label.map(w => w.text).join(' ')
      if (/countries or regions/i.test(name)) { countries = true; continue }
      if (/key metrics/i.test(name)) { list = true; continue }
      const kind = VALUES.find(v => v.row.test(name)) || (countries && COUNTRY.row.test(name) ? COUNTRY : null)
      // "Views", "Diamonds"… só valem na lista do Key metrics: na grade do topo o nome fica embaixo do número
      if (!kind || !label.length || (kind.list && !list)) continue
      const value = row.filter(w => w.x >= W * 0.6)
      const box = value.length ? value : label
      const h = Math.min(Math.max(...label.map(w => w.h)), W * 0.05)
      const y0 = Math.round(Math.min(...box.map(w => w.y0)) - h * 0.35)
      const y1 = Math.round(Math.max(...box.map(w => w.y1)) + h * (value.length ? 0.3 : 0.55))
      const x0 = Math.round(W * 0.7), x1 = Math.round(W * (kind.chars.includes('%') ? 0.935 : 0.91))
      await worker.setParameters({ tessedit_pageseg_mode: '7', tessedit_char_whitelist: kind.chars })
      const votes = []
      const first = value.map(w => w.text).join('')
      if (kind.ok.test(first)) votes.push(first)
      for (const size of [96, 64]) {
        const k = size / (y1 - y0)
        crop.width = Math.round((x1 - x0) * k) + 40; crop.height = size + 40
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, crop.width, crop.height)
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(canvas, x0, y0, x1 - x0, y1 - y0, 20, 20, crop.width - 40, size)
        const t = (await worker.recognize(crop)).data.text.replace(/\s/g, '')
        if (kind.ok.test(t)) votes.push(t)
        if (votes.length === 2 && bare(votes[0]) === bare(votes[1])) break   // as duas primeiras já concordam
      }
      const bar = kind.chars.includes('%') ? barPct(color, W, canvas.height, Math.round(Math.max(...label.map(w => w.y1)))) : null
      if (bar != null) {
        // fica a leitura que bate com a barra; se nenhuma bate, vale a barra
        const near = votes.filter(v => Math.abs(parseInt(v, 10) - bar) <= 1)
        votes.splice(0, votes.length, ...(near.length ? near : [`${bar}%`]))
      }
      if (!votes.length) continue
      const count = v => votes.filter(x => bare(x) === bare(v)).length
      // entre "8.1M" e "81M", vale o que tem ponto: a leitura perde ponto, não inventa
      let best = [...votes].sort((a, b) => count(b) - count(a) || b.includes('.') - a.includes('.'))[0]
      const m = best.match(NO_POINT)
      if (m) {
        const cur = (m[1] || '').length
        const i = decimalIndex(main, inkBox(main, x0, y0, x1, y1)) - cur
        if (i > 0 && i < m[2].length) best = `${m[1] || ''}${m[2].slice(0, i)}.${m[2].slice(i)}${m[3]}`
      }
      const at = value[0] || { x: x0, y0, y1, h, y: (y0 + y1) / 2 }
      row.splice(0, row.length, ...label, { ...at, text: best })
    }
  } finally {
    await worker.setParameters({ tessedit_pageseg_mode: '6', tessedit_char_whitelist: '' })
  }
}

async function readImage(worker, file) {
  const { canvas, color, w } = await prepare(file)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const { data } = await worker.recognize(canvas, {}, { text: true, blocks: true })
  const words = (data.blocks ?? []).flatMap(b => b.paragraphs.flatMap(p => p.lines.flatMap(l => l.words)))
  for (const word of words) {
    const m = word.text.match(NO_POINT)
    if (!m) continue
    const cur = m[1] || ''
    const i = decimalIndex(ctx, word.bbox) - cur.length
    if (i > 0 && i < m[2].length) word.text = `${cur}${m[2].slice(0, i)}.${m[2].slice(i)}${m[3]}`
  }
  const lines = rows(words)
  if (MONTH_PRINT.test(lines.map(row => row.map(w => w.text).join(' ')).join('\n'))) await rereadValues(worker, canvas, color, lines)
  const text = lines.map(row => row.map(w => w.text).join(' ')).join('\n')
  const league = lines.findIndex(row => /ma[il1]nta[il1]n|league\s*\S{1,3}\s*for|for\s*7\s*d/i.test(row.map(w => w.text).join(' ')))
  const dayRow = lines.findIndex((row, i) => i > league && /d[a@]y\s*[1lI|7]/i.test(row.map(w => w.text).join(' ')))
  if (league < 0 || dayRow < 0) return text
  // só as palavras de verdade: o ícone de diamante à esquerda vira um "O" alto e alargaria a faixa
  const only = (row, re) => row.filter(w => re.test(w.text))
  const top = Math.max(...only(lines[league], /^(maintain|league|for|days|\d|[a-d]\w?)$/i).map(w => w.y + w.h / 2))
  const bottom = Math.min(...only(lines[dayRow], /^(d[a@]y|[\dlI|])$/i).map(w => w.y - w.h / 2))
  return `${text}\nLeague days kept: ${countOrangeDots(color, w, Math.round(top), Math.round(bottom))}`
}

// Devolve o texto de cada print separado, para reconhecer o tipo de cada um
export async function readEach(files, onStatus) {
  onStatus?.('Preparando o leitor de prints…')
  const worker = await getWorker()
  const texts = []
  for (let i = 0; i < files.length; i++) {
    onStatus?.(`Lendo print ${i + 1} de ${files.length}…`)
    texts.push(await readImage(worker, files[i]))
  }
  return texts
}

export async function readScreenshots(files, onStatus) {
  return (await readEach(files, onStatus)).join('\n')
}
