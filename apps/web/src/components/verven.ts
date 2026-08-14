/**
 * Een kleine kleurenlegger voor de tekstbewerker.
 *
 * Geen pakket van buiten: die brengen honderden kilobytes en tientallen talen
 * mee waarvan we er zes gebruiken. Dit is bewust grof en herkent alleen de
 * dingen die een regel leesbaar maken: wat commentaar is, wat tekst is, en wat
 * een sleutelwoord is. Bij twijfel blijft het gewoon zwart, en dat is prima.
 */
export type Taal = 'md' | 'js' | 'json' | 'css' | 'html' | 'sql' | 'sh' | 'geen'

export function taalVan(naam: string): Taal {
  const ext = naam.slice(naam.lastIndexOf('.') + 1).toLowerCase()
  if (['md', 'markdown'].includes(ext)) return 'md'
  if (['js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx'].includes(ext)) return 'js'
  if (ext === 'json') return 'json'
  if (['css', 'scss'].includes(ext)) return 'css'
  if (['html', 'htm', 'xml', 'svg'].includes(ext)) return 'html'
  if (ext === 'sql') return 'sql'
  if (['sh', 'bash', 'zsh', 'env'].includes(ext)) return 'sh'
  return 'geen'
}

const WOORDEN: Partial<Record<Taal, RegExp>> = {
  js: /\b(const|let|var|function|return|if|else|for|while|import|export|from|class|new|await|async|try|catch|throw|type|interface)\b/g,
  sql: /\b(select|from|where|insert|into|values|update|set|delete|join|left|inner|on|group|order|by|limit|create|table|index|and|or|not|null)\b/gi,
  sh: /\b(if|then|fi|for|do|done|while|case|esac|echo|export|source|return|function)\b/g,
  css: /(@media|@import|!important)/g,
}

/** Zet tekst om in stukjes met een soort erbij. */
export type Stuk = { tekst: string; soort: string }

export function verf(tekst: string, taal: Taal): Stuk[] {
  if (taal === 'geen') return [{ tekst, soort: '' }]
  if (taal === 'md') return verfMarkdown(tekst)

  const stukken: Stuk[] = []
  // Eerst het grove werk: commentaar en tekst tussen aanhalingstekens. Die
  // mogen niet opnieuw doorzocht worden, want een sleutelwoord in een string is
  // geen sleutelwoord.
  const grof =
    taal === 'sh'
      ? /(#[^\n]*)|('[^'\n]*'|"[^"\n]*")/g
      : /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|--[^\n]*)|('[^'\n]*'|"[^"\n]*"|`[^`]*`)/g

  let plek = 0
  for (const treffer of tekst.matchAll(grof)) {
    const start = treffer.index
    if (start > plek) stukken.push(...verfWoorden(tekst.slice(plek, start), taal))
    stukken.push({ tekst: treffer[0], soort: treffer[1] ? 'commentaar' : 'tekst' })
    plek = start + treffer[0].length
  }
  if (plek < tekst.length) stukken.push(...verfWoorden(tekst.slice(plek), taal))
  return stukken
}

function verfWoorden(deel: string, taal: Taal): Stuk[] {
  const patroon = WOORDEN[taal]
  const stukken: Stuk[] = []
  let plek = 0

  if (patroon) {
    for (const treffer of deel.matchAll(patroon)) {
      const start = treffer.index
      if (start > plek) stukken.push({ tekst: deel.slice(plek, start), soort: '' })
      stukken.push({ tekst: treffer[0], soort: 'woord' })
      plek = start + treffer[0].length
    }
  }

  // Getallen kleuren we in elke taal; dat helpt in json en css het meest.
  const rest = deel.slice(plek)
  let binnen = 0
  for (const treffer of rest.matchAll(/\b\d+(\.\d+)?\b/g)) {
    const start = treffer.index
    if (start > binnen) stukken.push({ tekst: rest.slice(binnen, start), soort: '' })
    stukken.push({ tekst: treffer[0], soort: 'getal' })
    binnen = start + treffer[0].length
  }
  if (binnen < rest.length) stukken.push({ tekst: rest.slice(binnen), soort: '' })

  return stukken
}

/** Markdown krijgt een eigen behandeling: koppen, nadruk, code en links. */
function verfMarkdown(tekst: string): Stuk[] {
  const stukken: Stuk[] = []
  const patroon = /(^#{1,6} [^\n]*)|(`[^`\n]+`|```[\s\S]*?```)|(\*\*[^*\n]+\*\*|_[^_\n]+_)|(\[[^\]\n]+\]\([^)\n]+\))/gm

  let plek = 0
  for (const treffer of tekst.matchAll(patroon)) {
    const start = treffer.index
    if (start > plek) stukken.push({ tekst: tekst.slice(plek, start), soort: '' })
    stukken.push({
      tekst: treffer[0],
      soort: treffer[1] ? 'kop' : treffer[2] ? 'code' : treffer[3] ? 'nadruk' : 'link',
    })
    plek = start + treffer[0].length
  }
  if (plek < tekst.length) stukken.push({ tekst: tekst.slice(plek), soort: '' })
  return stukken
}

/**
 * Markdown naar html, voor de voorvertoning naast de bewerker.
 *
 * Alles wordt eerst geescaped en daarna pas opgemaakt, zodat er nooit html uit
 * het bestand zelf in de pagina belandt. Een markdown-bestand is invoer van
 * een gebruiker, en die kan een script bevatten.
 */
export function naarHtml(markdown: string): string {
  const veilig = markdown
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

  return veilig
    // De taalaanduiding achter de eerste ``` hoort niet in de uitvoer.
    .replace(/```[a-z0-9]*\n?([\s\S]*?)```/gi, '<pre><code>$1</code></pre>')
    .replace(/^###### (.*)$/gm, '<h6>$1</h6>')
    .replace(/^##### (.*)$/gm, '<h5>$1</h5>')
    .replace(/^#### (.*)$/gm, '<h4>$1</h4>')
    .replace(/^### (.*)$/gm, '<h3>$1</h3>')
    .replace(/^## (.*)$/gm, '<h2>$1</h2>')
    .replace(/^# (.*)$/gm, '<h1>$1</h1>')
    .replace(/^&gt; (.*)$/gm, '<blockquote>$1</blockquote>')
    .replace(/^[-*] (.*)$/gm, '<li>$1</li>')
    .replace(/(<li>[\s\S]*?<\/li>)(?!\s*<li>)/g, '<ul>$1</ul>')
    .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    // Alleen http en https in een link; javascript: hoort hier niet thuis.
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" rel="noreferrer noopener">$1</a>')
    .replace(/\n{2,}/g, '</p><p>')
    .replace(/^/, '<p>')
    .replace(/$/, '</p>')
}
