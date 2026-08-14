import type { SVGProps } from 'react'

/**
 * Lijn-iconen, zelf getekend zodat ze onderling kloppen: hetzelfde raster van
 * 24, dezelfde lijndikte van 1,5 en dezelfde ronde uiteinden. Een pakket van
 * buiten zou drie keer zoveel iconen meebrengen als we gebruiken, en elk pakket
 * heeft net een andere maatvoering.
 */
function Icoon({ size = 18, children, ...rest }: SVGProps<SVGSVGElement> & { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      {children}
    </svg>
  )
}

type P = { size?: number; className?: string }

export const IcoonZoek = (p: P) => (
  <Icoon {...p}>
    <circle cx="11" cy="11" r="6.5" />
    <path d="m20 20-3.6-3.6" />
  </Icoon>
)

export const IcoonMap = (p: P) => (
  <Icoon {...p}>
    <path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l2 2.5h7A1.5 1.5 0 0 1 19 10v7.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 3 17.5z" />
  </Icoon>
)

export const IcoonBestand = (p: P) => (
  <Icoon {...p}>
    <path d="M14 3H7a1.5 1.5 0 0 0-1.5 1.5v15A1.5 1.5 0 0 0 7 21h10a1.5 1.5 0 0 0 1.5-1.5V7.5z" />
    <path d="M14 3v4.5h4.5" />
  </Icoon>
)

export const IcoonAlleBestanden = (p: P) => (
  <Icoon {...p}>
    <path d="M4 6.5A1.5 1.5 0 0 1 5.5 5h3.2l1.8 2.2h8A1.5 1.5 0 0 1 20 8.7" />
    <path d="M3.6 11h16.8l-1.5 7.2A1.5 1.5 0 0 1 17.4 19.4H6.6a1.5 1.5 0 0 1-1.5-1.2z" />
  </Icoon>
)

export const IcoonDelen = (p: P) => (
  <Icoon {...p}>
    <circle cx="17.5" cy="6" r="2.5" />
    <circle cx="6.5" cy="12" r="2.5" />
    <circle cx="17.5" cy="18" r="2.5" />
    <path d="m8.8 10.8 6.4-3.5M8.8 13.2l6.4 3.5" />
  </Icoon>
)

export const IcoonPrullenbak = (p: P) => (
  <Icoon {...p}>
    <path d="M4.5 7h15M9.5 7V5.5A1.5 1.5 0 0 1 11 4h2a1.5 1.5 0 0 1 1.5 1.5V7" />
    <path d="M6.5 7 7.4 19a1.5 1.5 0 0 0 1.5 1.4h6.2a1.5 1.5 0 0 0 1.5-1.4L17.5 7" />
    <path d="M10.5 11v5.5M13.5 11v5.5" />
  </Icoon>
)

export const IcoonInstellingen = (p: P) => (
  <Icoon {...p}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 14.5a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-2.7 1.1v.3a2 2 0 1 1-4 0v-.2a1.6 1.6 0 0 0-2.8-1.1l-.1.1A2 2 0 1 1 4.4 16l.1-.1a1.6 1.6 0 0 0-1.1-2.7H3a2 2 0 1 1 0-4h.2a1.6 1.6 0 0 0 1.1-2.8l-.1-.1A2 2 0 1 1 7 3.5l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V2a2 2 0 1 1 4 0v.2a1.6 1.6 0 0 0 2.7 1.1l.1-.1A2 2 0 1 1 19.6 6l-.1.1a1.6 1.6 0 0 0-.3 1.8v.1a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.2a1.6 1.6 0 0 0-1.4 1z" />
  </Icoon>
)

export const IcoonGebruikers = (p: P) => (
  <Icoon {...p}>
    <circle cx="10" cy="8" r="3.2" />
    <path d="M4.5 19.5c0-3 2.5-5 5.5-5s5.5 2 5.5 5" />
    <path d="M16.5 5.6a3.2 3.2 0 0 1 0 5.6M18 14.9c1.6.6 2.8 2.2 2.8 4.6" />
  </Icoon>
)

export const IcoonGroep = (p: P) => (
  <Icoon {...p}>
    <rect x="3.5" y="4" width="7" height="7" rx="1.5" />
    <rect x="13.5" y="4" width="7" height="7" rx="1.5" />
    <rect x="3.5" y="13" width="7" height="7" rx="1.5" />
    <rect x="13.5" y="13" width="7" height="7" rx="1.5" />
  </Icoon>
)

export const IcoonLogboek = (p: P) => (
  <Icoon {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 1.8" />
  </Icoon>
)

export const IcoonSleutel = (p: P) => (
  <Icoon {...p}>
    <circle cx="8" cy="15.5" r="3.5" />
    <path d="m10.6 13 8-8M16.5 7.5l2 2M14 10l2 2" />
  </Icoon>
)

export const IcoonUpload = (p: P) => (
  <Icoon {...p}>
    <path d="M12 16V4.5M8.5 8 12 4.5 15.5 8" />
    <path d="M4.5 15v3.5A1.5 1.5 0 0 0 6 20h12a1.5 1.5 0 0 0 1.5-1.5V15" />
  </Icoon>
)

export const IcoonNieuweMap = (p: P) => (
  <Icoon {...p}>
    <path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l2 2.5h7A1.5 1.5 0 0 1 19 10v7.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 3 17.5z" />
    <path d="M11 12.5h4M13 10.5v4" />
  </Icoon>
)

export const IcoonDownload = (p: P) => (
  <Icoon {...p}>
    <path d="M12 4.5V16M8.5 12.5 12 16l3.5-3.5" />
    <path d="M4.5 15v3.5A1.5 1.5 0 0 0 6 20h12a1.5 1.5 0 0 0 1.5-1.5V15" />
  </Icoon>
)

export const IcoonPijlRechts = (p: P) => (
  <Icoon {...p}>
    <path d="m9 5.5 6.5 6.5L9 18.5" />
  </Icoon>
)

export const IcoonChevronOnder = (p: P) => (
  <Icoon {...p}>
    <path d="m6.5 9.5 5.5 5 5.5-5" />
  </Icoon>
)

export const IcoonSter = (p: P & { gevuld?: boolean }) => (
  <Icoon {...p} fill={p.gevuld ? 'currentColor' : 'none'}>
    <path d="m12 4.5 2.4 4.9 5.4.8-3.9 3.8.9 5.4-4.8-2.5-4.8 2.5.9-5.4-3.9-3.8 5.4-.8z" />
  </Icoon>
)

export const IcoonSnelkoppeling = (p: P) => (
  <Icoon {...p}>
    <path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l2 2.5h7A1.5 1.5 0 0 1 19 10v7.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 3 17.5z" />
    <path d="M9 15.5 14 11M14 11h-3M14 11v3" />
  </Icoon>
)

export const IcoonChevronRechts = (p: P) => (
  <Icoon {...p}>
    <path d="m9.5 6.5 5 5.5-5 5.5" />
  </Icoon>
)

export const IcoonLijst = (p: P) => (
  <Icoon {...p}>
    <path d="M4 7h16M4 12h16M4 17h16" />
  </Icoon>
)

export const IcoonLijstCompact = (p: P) => (
  <Icoon {...p}>
    <path d="M4 6h16M4 9.5h16M4 13h16M4 16.5h16M4 20h16" />
  </Icoon>
)

export const IcoonRaster = (p: P) => (
  <Icoon {...p}>
    <rect x="4" y="4" width="7" height="7" rx="1.5" />
    <rect x="13" y="4" width="7" height="7" rx="1.5" />
    <rect x="4" y="13" width="7" height="7" rx="1.5" />
    <rect x="13" y="13" width="7" height="7" rx="1.5" />
  </Icoon>
)

export const IcoonGalerij = (p: P) => (
  <Icoon {...p}>
    <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
    <circle cx="8.5" cy="9.5" r="1.4" />
    <path d="m4 17 4.5-4.5 3.5 3.5 3-3L20 17" />
  </Icoon>
)

export const IcoonKolommen = (p: P) => (
  <Icoon {...p}>
    <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
    <path d="M9 4.5v15M15 4.5v15" />
  </Icoon>
)

export const IcoonSchuif = (p: P) => (
  <Icoon {...p}>
    <path d="M4 8h11M18.5 8H20M4 16h4M11.5 16H20" />
    <circle cx="16.5" cy="8" r="1.8" />
    <circle cx="9.5" cy="16" r="1.8" />
  </Icoon>
)

export const IcoonVerf = (p: P) => (
  <Icoon {...p}>
    <path d="M12 3.5a8.5 8.5 0 0 0 0 17c1.4 0 2-.8 2-1.7 0-1.2-1-1.6-1-2.6 0-.8.6-1.4 1.5-1.4H16a4.5 4.5 0 0 0 4.5-4.5c0-3.7-3.8-6.8-8.5-6.8Z" />
    <circle cx="8.2" cy="10.5" r="1" fill="currentColor" stroke="none" />
    <circle cx="12" cy="7.8" r="1" fill="currentColor" stroke="none" />
    <circle cx="15.8" cy="10.5" r="1" fill="currentColor" stroke="none" />
  </Icoon>
)

export const IcoonInfo = (p: P) => (
  <Icoon {...p} size={p.size ?? 14}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 11v5.5M12 7.8v.4" />
  </Icoon>
)

export const IcoonVraag = (p: P) => (
  <Icoon {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M9.7 9.5a2.4 2.4 0 1 1 3.2 2.3c-.6.2-.9.8-.9 1.4v.4M12 16.6v.3" />
  </Icoon>
)

export const IcoonSchild = (p: P) => (
  <Icoon {...p}>
    <path d="M12 3.5 5 6v5.5c0 4 2.9 7.6 7 9 4.1-1.4 7-5 7-9V6z" />
  </Icoon>
)

export const IcoonKluis = (p: P) => (
  <Icoon {...p}>
    <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
    <circle cx="11" cy="12" r="3.5" />
    <path d="M11 8.5v-1M11 16.5v1M14.5 12h1M6.5 12h1" />
  </Icoon>
)

export const IcoonGeschiedenis = (p: P) => (
  <Icoon {...p}>
    <path d="M4 12a8 8 0 1 0 2.4-5.7" />
    <path d="M4 4.5V9h4.5" />
    <path d="M12 8v4.3l2.8 1.7" />
  </Icoon>
)

export const IcoonSluiten = (p: P) => (
  <Icoon {...p}>
    <path d="m7 7 10 10M17 7 7 17" />
  </Icoon>
)

/**
 * Tegel-iconen: tweekleurig en verzadigd, zoals in de referentie.
 *
 * Een gevulde massa in dezelfde kleur op lage dekking, met daaroverheen een
 * stevige lijn op volle kleur. Beide uit `currentColor`, zodat de tegel alleen
 * zijn kleur hoeft te zetten. Dit zijn nadrukkelijk andere iconen dan die in de
 * zijbalk: daar is dun en grijs juist goed, hier zou dat verdwijnen tegen de
 * pastelachtergrond.
 */
function Duo({ size = 20, children, ...rest }: SVGProps<SVGSVGElement> & { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      {children}
    </svg>
  )
}

const massa = { fill: 'currentColor', stroke: 'none', opacity: 0.22 } as const

export const DuoUpload = (p: P) => (
  <Duo {...p}>
    <path {...massa} d="M4 14h16v4.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5z" />
    <path d="M12 15.5V3.5M8 7l4-3.5L16 7" />
    <path d="M4 14v4.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V14" />
  </Duo>
)

export const DuoNieuweMap = (p: P) => (
  <Duo {...p}>
    <path
      {...massa}
      d="M3 8.5A1.5 1.5 0 0 1 4.5 7h4L10.5 9.5h9A1.5 1.5 0 0 1 21 11v6.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"
    />
    <path d="M3 8.5A1.5 1.5 0 0 1 4.5 7h4l2 2.5h9a1.5 1.5 0 0 1 1.5 1.5v6.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z" />
    <path d="M9.5 14h5M12 11.5v5" />
  </Duo>
)

export const DuoDelen = (p: P) => (
  <Duo {...p}>
    <circle {...massa} cx="18" cy="6" r="3" />
    <circle {...massa} cx="6" cy="12" r="3" />
    <circle {...massa} cx="18" cy="18" r="3" />
    <circle cx="18" cy="6" r="3" />
    <circle cx="6" cy="12" r="3" />
    <circle cx="18" cy="18" r="3" />
    <path d="m8.7 10.6 6.6-3.3M8.7 13.4l6.6 3.3" />
  </Duo>
)

export const DuoSleutel = (p: P) => (
  <Duo {...p}>
    <circle {...massa} cx="7.5" cy="16" r="4" />
    <circle cx="7.5" cy="16" r="4" />
    <path d="m10.6 13.2 8.4-8.4M16.4 7.4l2.2 2.2M13.8 10l2.2 2.2" />
  </Duo>
)

export const DuoMap = (p: P) => (
  <Duo {...p}>
    <path
      {...massa}
      d="M3 8.5A1.5 1.5 0 0 1 4.5 7h4l2 2.5h9a1.5 1.5 0 0 1 1.5 1.5v6.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"
    />
    <path d="M3 8.5A1.5 1.5 0 0 1 4.5 7h4l2 2.5h9a1.5 1.5 0 0 1 1.5 1.5v6.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z" />
  </Duo>
)

export const DuoBestand = (p: P) => (
  <Duo {...p}>
    <path
      {...massa}
      d="M14 3H7a1.5 1.5 0 0 0-1.5 1.5v15A1.5 1.5 0 0 0 7 21h10a1.5 1.5 0 0 0 1.5-1.5V7.5z"
    />
    <path d="M14 3H7a1.5 1.5 0 0 0-1.5 1.5v15A1.5 1.5 0 0 0 7 21h10a1.5 1.5 0 0 0 1.5-1.5V7.5z" />
    <path d="M14 3v4.5h4.5" />
  </Duo>
)

/** De cilinder uit de referentie, daar gebruikt voor opslag. */
export const DuoOpslag = (p: P) => (
  <Duo {...p}>
    <path {...massa} d="M5 6.5c0 1.7 3.1 3 7 3s7-1.3 7-3v11c0 1.7-3.1 3-7 3s-7-1.3-7-3z" />
    <ellipse cx="12" cy="6.5" rx="7" ry="3" />
    <path d="M5 6.5v11c0 1.7 3.1 3 7 3s7-1.3 7-3v-11" />
    <path d="M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3" />
  </Duo>
)

export const DuoSchild = (p: P) => (
  <Duo {...p}>
    <path {...massa} d="M12 3 5 5.7v5.6c0 4.1 2.9 7.8 7 9.2 4.1-1.4 7-5.1 7-9.2V5.7z" />
    <path d="M12 3 5 5.7v5.6c0 4.1 2.9 7.8 7 9.2 4.1-1.4 7-5.1 7-9.2V5.7z" />
    <path d="m9.2 12 2 2 3.6-3.8" />
  </Duo>
)
