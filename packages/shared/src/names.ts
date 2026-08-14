export class InvalidNameError extends Error {}

// eslint-disable-next-line no-control-regex -- stuurtekens opsporen is precies het doel
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/
// Unicode-tekens die de leesrichting omkeren; daarmee kun je "factuur.exe"
// laten lezen als "factuur.txt". Ze horen nooit in een bestandsnaam.
const BIDI_OVERRIDES = /[\u202a-\u202e\u2066-\u2069]/

/**
 * Normaliseert en valideert een bestands- of mapnaam.
 *
 * Namen komen nooit in een pad terecht: bestandsinhoud staat op schijf onder
 * een random UUID. Deze controle gaat dus niet over path traversal maar over
 * wat een naam mag zijn, en houdt rekening met namen die er anders uitzien dan
 * ze zijn.
 */
export function normalizeName(raw: string): string {
  const name = raw.normalize('NFC').trim()

  if (name === '') throw new InvalidNameError('Naam mag niet leeg zijn')
  if (name === '.' || name === '..') throw new InvalidNameError('Naam mag niet . of .. zijn')
  if (name.includes('/') || name.includes('\\')) {
    throw new InvalidNameError('Naam mag geen / of \\ bevatten')
  }
  if (CONTROL_CHARS.test(name)) throw new InvalidNameError('Naam bevat een stuurteken')
  if (BIDI_OVERRIDES.test(name)) {
    throw new InvalidNameError('Naam bevat een teken dat de leesrichting omkeert')
  }
  if (name.endsWith('.')) throw new InvalidNameError('Naam mag niet op een punt eindigen')
  if (new TextEncoder().encode(name).length > 255) throw new InvalidNameError('Naam is te lang')

  return name
}

/**
 * Vult een hernoempatroon in voor een selectie.
 *
 * `{n}` is het volgnummer, met voorloopnullen tot de breedte van de selectie.
 * `{naam}` is de oude naam zonder extensie, `{ext}` de extensie met punt. Bevat
 * het patroon zelf geen punt, dan blijft de oorspronkelijke extensie eraan
 * zitten: een bestand zijn extensie afnemen is zelden de bedoeling en altijd
 * vervelend.
 *
 * Staat hier en niet in de api, omdat de invoervelden hetzelfde voorbeeld
 * tonen als wat de server straks doet. Twee kopieen zouden uit elkaar lopen.
 */
export function applyPattern(pattern: string, name: string, index: number, width: number): string {
  const dot = name.lastIndexOf('.')
  const stem = dot > 0 ? name.slice(0, dot) : name
  const extension = dot > 0 ? name.slice(dot) : ''

  const filled = pattern
    .replaceAll('{n}', String(index + 1).padStart(width, '0'))
    .replaceAll('{naam}', stem)
    .replaceAll('{ext}', extension)

  return filled.includes('.') || !extension ? filled : `${filled}${extension}`
}

/** Voegt " (2)", " (3)" enzovoort toe, met behoud van de extensie. */
export function nextFreeName(name: string, taken: ReadonlySet<string>): string {
  if (!taken.has(name)) return name

  const dot = name.lastIndexOf('.')
  const stem = dot > 0 ? name.slice(0, dot) : name
  const extension = dot > 0 ? name.slice(dot) : ''

  for (let n = 2; ; n++) {
    const candidate = `${stem} (${n})${extension}`
    if (!taken.has(candidate)) return candidate
  }
}
