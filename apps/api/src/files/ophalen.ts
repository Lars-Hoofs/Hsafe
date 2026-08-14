import { lookup as dnsLookup, type LookupOptions } from 'node:dns'
import { request as httpsRequest } from 'node:https'
import { isIP } from 'node:net'
import { Readable, Transform } from 'node:stream'

/**
 * Een bestand ophalen dat de gebruiker alleen als URL heeft.
 *
 * Dit is de gevaarlijkste vorm van invoer die een applicatie kan krijgen: de
 * server maakt een verbinding naar een adres dat de gebruiker kiest. Zonder
 * maatregelen laat je daarmee iedereen met een account de binnenkant van je
 * netwerk aftasten, en op een cloudserver ook de metadata-dienst uitlezen waar
 * de sleutels van de machine in zitten.
 *
 * Wat we daartegen doen:
 *
 *  1. Alleen https. Geen file:, geen gopher:, geen http: dat naar binnen wijst.
 *  2. Elk adres waarnaar verbonden wordt, wordt op het moment van verbinden
 *     getoetst tegen de privé-reeksen. Dat gebeurt in de `lookup`-haak van de
 *     verbinding zelf en niet vooraf, want een dns-naam die eerst een publiek
 *     adres teruggeeft en bij de tweede vraag een privé adres (dns-rebinding)
 *     zou een controle vooraf gewoon passeren.
 *  3. Omleidingen worden met de hand gevolgd, hooguit drie diep, en elke stap
 *     doorloopt dezelfde controles. Een publieke URL die naar 169.254.169.254
 *     omleidt is anders alsnog raak.
 *  4. Een harde grens op omvang en tijd.
 */
const MAX_REDIRECTS = 3
const TIMEOUT_MS = 20_000

/** Reeksen die nooit vanaf de server benaderd mogen worden. */
function isPrive(adres: string): boolean {
  const soort = isIP(adres)

  if (soort === 4) {
    const [a = 0, b = 0] = adres.split('.').map(Number)
    return (
      a === 0 || // dit netwerk
      a === 10 || // privé
      a === 127 || // loopback
      (a === 169 && b === 254) || // link-local, inclusief de metadata-dienst
      (a === 172 && b >= 16 && b <= 31) || // privé
      (a === 192 && b === 168) || // privé
      (a === 100 && b >= 64 && b <= 127) || // carrier-grade nat
      a >= 224 // multicast en gereserveerd
    )
  }

  if (soort === 6) {
    const kaal = adres.toLowerCase().replace(/^\[|\]$/g, '')
    if (kaal === '::' || kaal === '::1') return true
    // Een ipv4-adres vermomd als ipv6 telt met dezelfde regels mee. Het komt in
    // twee schrijfwijzen voor, en de URL-klasse zet de eerste om in de tweede:
    // ::ffff:127.0.0.1 wordt ::ffff:7f00:1.
    const ingebed = /^::ffff:(.+)$/.exec(kaal)
    if (ingebed) {
      const rest = ingebed[1]!
      if (rest.includes('.')) return isPrive(rest)

      const [hoog, laag] = rest.split(':')
      const getal = (Number.parseInt(hoog ?? '', 16) << 16) | Number.parseInt(laag ?? '0', 16)
      if (Number.isFinite(getal)) {
        const punten = [24, 16, 8, 0].map((schuif) => (getal >>> schuif) & 255).join('.')
        return isPrive(punten)
      }
    }
    return (
      kaal.startsWith('fe80') || // link-local
      kaal.startsWith('fc') || // unique local
      kaal.startsWith('fd') || // unique local
      kaal.startsWith('ff') // multicast
    )
  }

  return true
}

export class OnveiligAdres extends Error {}

/**
 * De lookup die de verbinding gebruikt; hij weigert privé adressen.
 *
 * De opties van de aanroeper worden doorgegeven en niet overschreven. Node
 * vraagt bij het verbinden om alle adressen tegelijk (`all: true`) zodat het
 * zelf tussen ipv4 en ipv6 kan kiezen, en verwacht dan een lijst terug; een
 * enkel adres teruggeven laat de verbinding stukgaan.
 *
 * Als ook maar een van de gevonden adressen binnen het netwerk ligt, weigeren
 * we de hele naam. Welk adres Node uiteindelijk kiest ligt niet bij ons, dus
 * de rest eruit filteren zou de keuze aan het toeval overlaten.
 */
const veiligeLookup: typeof dnsLookup = ((
  naam: string,
  opties: Parameters<typeof dnsLookup>[1],
  klaar: (fout: Error | null, ...rest: unknown[]) => void,
) => {
  const roep = (typeof opties === 'function' ? opties : klaar) as (
    fout: Error | null,
    ...rest: unknown[]
  ) => void
  const dnsOpties: LookupOptions = typeof opties === 'function' ? {} : (opties ?? {})

  dnsLookup(naam, { ...dnsOpties, all: true }, (fout, adressen) => {
    if (fout) return roep(fout)

    const lijst = adressen as { address: string; family: number }[]
    if (lijst.some((item) => isPrive(item.address))) {
      return roep(new OnveiligAdres(`${naam} wijst naar een adres binnen het netwerk`))
    }
    if (!lijst.length) return roep(new OnveiligAdres(`${naam} levert geen adres op`))

    // Terug in de vorm die de aanroeper vroeg.
    if (dnsOpties.all) return roep(null, lijst)
    roep(null, lijst[0]!.address, lijst[0]!.family)
  })
}) as typeof dnsLookup

/**
 * Laat een stroom door en breekt af zodra hij over de grens gaat.
 *
 * Een schakel in de pijplijn en geen 'data'-haak: zo'n haak zet de stroom
 * meteen in beweging, en dan lopen de bytes weg in de tijd tussen het antwoord
 * en de plek waar hij echt gelezen wordt.
 */
export function begrens(bron: Readable, maxBytes: number): Readable {
  let geteld = 0
  const teller = new Transform({
    transform(blok: Buffer, _codering, klaar) {
      geteld += blok.length
      if (geteld > maxBytes) {
        klaar(new OnveiligAdres('Dat bestand is groter dan hier is toegestaan'))
        return
      }
      klaar(null, blok)
    },
  })
  bron.on('error', (fout: Error) => teller.destroy(fout))
  bron.pipe(teller)
  return teller
}

export type Opgehaald = {
  stroom: Readable
  /** Wat de server beweerde; de naam wordt daarna alsnog genormaliseerd. */
  naam: string
  mime: string
  /** Null als de server geen lengte meegaf. */
  bytes: number | null
}

/** De bestandsnaam uit content-disposition, of anders uit het pad. */
function naamUit(url: URL, disposition: string | undefined): string {
  const ster = /filename\*=UTF-8''([^;]+)/i.exec(disposition ?? '')
  if (ster?.[1]) return decodeURIComponent(ster[1])

  const gewoon = /filename="?([^";]+)"?/i.exec(disposition ?? '')
  if (gewoon?.[1]) return gewoon[1]

  const laatste = decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() ?? '')
  return laatste || 'download'
}

export async function haalOp(rauweUrl: string, maxBytes: number): Promise<Opgehaald> {
  let url: URL
  try {
    url = new URL(rauweUrl)
  } catch {
    throw new OnveiligAdres('Dat is geen geldige URL')
  }

  for (let stap = 0; stap <= MAX_REDIRECTS; stap++) {
    if (url.protocol !== 'https:') {
      throw new OnveiligAdres('Alleen https-adressen worden opgehaald')
    }
    // Een letterlijk privé ip in de URL komt nooit bij de lookup langs. Let op
    // de blokhaken: URL.hostname levert een ipv6-adres als "[::1]" terug, en
    // met haken eromheen herkent isIP het niet als adres.
    const gastheer = url.hostname.replace(/^\[|\]$/g, '')
    if (isIP(gastheer) && isPrive(gastheer)) {
      throw new OnveiligAdres('Dat adres ligt binnen het netwerk')
    }

    const antwoord = await new Promise<{
      status: number
      headers: Record<string, string | string[] | undefined>
      stroom: Readable
    }>((klaar, mis) => {
      const verzoek = httpsRequest(
        url,
        {
          method: 'GET',
          lookup: veiligeLookup,
          timeout: TIMEOUT_MS,
          headers: { 'user-agent': 'Kluis', accept: '*/*' },
        },
        (res) => klaar({ status: res.statusCode ?? 0, headers: res.headers, stroom: res }),
      )
      verzoek.on('timeout', () => verzoek.destroy(new OnveiligAdres('De server antwoordt niet')))
      verzoek.on('error', mis)
      verzoek.end()
    })

    const plek = antwoord.headers.location
    if (antwoord.status >= 300 && antwoord.status < 400 && typeof plek === 'string') {
      antwoord.stroom.resume()
      url = new URL(plek, url)
      continue
    }

    if (antwoord.status !== 200) {
      antwoord.stroom.resume()
      throw new OnveiligAdres(`De server antwoordde met ${antwoord.status}`)
    }

    const lengte = Number(antwoord.headers['content-length'] ?? NaN)
    if (Number.isFinite(lengte) && lengte > maxBytes) {
      antwoord.stroom.destroy()
      throw new OnveiligAdres('Dat bestand is groter dan hier is toegestaan')
    }

    // Ook zonder content-length blijft de grens gelden: we tellen mee en
    // breken af zodra hij overschreden wordt.
    //
    // Dat gebeurt met een schakel in de pijplijn en niet met een 'data'-haak:
    // zo'n haak zet de stroom meteen in beweging, en dan lopen de bytes weg
    // in de tijd tussen dit antwoord en de plek waar hij echt gelezen wordt.
    const teller = begrens(antwoord.stroom, maxBytes)

    const type = antwoord.headers['content-type']
    return {
      stroom: teller,
      naam: naamUit(url, antwoord.headers['content-disposition'] as string | undefined),
      mime: (typeof type === 'string' ? type.split(';')[0]?.trim() : '') || 'application/octet-stream',
      bytes: Number.isFinite(lengte) ? lengte : null,
    }
  }

  throw new OnveiligAdres('Te veel omleidingen')
}
