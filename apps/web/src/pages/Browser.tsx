import { applyPattern } from '@kluis/shared'
import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react'
import {
  alsEntry,
  api,
  ApiError,
  bulkSamenvatting,
  grootte,
  kantoorbestand,
  opgemaakt,
  toonbaar,
  type BulkUitkomst,
  type Entry,
  type Folder,
  type SearchResult,
  type User,
} from '../api.js'
import { Detail } from '../components/Detail.js'
import { Dialog } from '../components/Dialog.js'
import { Kolomweergave } from '../components/Kolomweergave.js'
import { Kruimels } from '../components/Kruimels.js'
import { Labels } from '../components/Labels.js'
import { Mapkiezer } from '../components/Mapkiezer.js'
import { Palet } from '../components/Palet.js'
import { Raster } from '../components/Raster.js'
import { Schil } from '../components/Schil.js'
import { useSelectie } from '../components/selectie.js'
import { useUploads, type BijConflict } from '../components/uploads.js'
import { Wachtrij } from '../components/Wachtrij.js'
import { Sleepkader } from '../components/Sleepkader.js'
import { Uiterlijk } from '../components/Uiterlijk.js'
import { sorteer, useWeergave, KOLOMMEN, type Kolom } from '../components/weergave.js'
import { Weergavebalk } from '../components/Weergavebalk.js'
import { alsQuery, Fragment, Zoekfilters, type Filters } from '../components/Zoekfilters.js'
import {
  DuoBestand,
  DuoDelen,
  DuoMap,
  DuoNieuweMap,
  DuoOpslag,
  DuoSchild,
  DuoSleutel,
  DuoUpload,
  IcoonBestand,
  IcoonDownload,
  IcoonInfo,
  IcoonMap,
  IcoonNieuweMap,
  IcoonPijlRechts,
  IcoonSnelkoppeling,
  IcoonSter,
  IcoonUpload,
} from '../components/Icons.js'
import { Delen } from './Delen.js'
import { Rechten } from './Rechten.js'
import { Versies } from './Versies.js'

type Dialoog =
  | { soort: 'delen'; entry: Entry }
  | { soort: 'rechten'; entry: Entry }
  | { soort: 'versies'; entry: Entry }
  | { soort: 'voorbeeld'; entry: Entry; url: string }
  | { soort: 'verplaats' }
  | { soort: 'kopieer' }
  | { soort: 'patroon' }
  | { soort: 'labels' }
  | { soort: 'uiterlijk'; entry: Entry }
  | { soort: 'snelkoppeling' }
  | { soort: 'vanurl' }
  | null

/** /f/<id> in de adresbalk, en alles anders betekent de hoofdmap. */
function mapUitPad(): string {
  return /^\/f\/(.+)$/.exec(location.pathname)?.[1] ?? 'root'
}

const BAND_WEG = 'kluis.band-weg'

/** Welke bestanden in de ingebouwde tekstbewerker open kunnen. */
const TEKST = /\.(md|markdown|txt|csv|log|json|ya?ml|js|ts|tsx|jsx|css|scss|html?|xml|sql|sh|env)$/i
const bewerkbaar = (entry: Entry) => entry.kind === 'file' && TEKST.test(entry.name)

export function Browser({ user, onLoggedOut }: { user: User; onLoggedOut: () => void }) {
  const [folderId, setFolderId] = useState(mapUitPad)
  const [folder, setFolder] = useState<Folder | null>(null)
  const [zoekterm, setZoekterm] = useState('')
  const [treffers, setTreffers] = useState<SearchResult[] | null>(null)
  const [fout, setFout] = useState<string | null>(null)
  const [sleept, setSleept] = useState(false)
  const [dialoog, setDialoog] = useState<Dialoog>(null)
  const [officeAan, setOfficeAan] = useState(false)
  const [maxBytes, setMaxBytes] = useState<number | null>(null)
  const [bandWeg, setBandWeg] = useState(() => localStorage.getItem(BAND_WEG) === 'ja')
  const [melding, setMelding] = useState<string | null>(null)
  const [detail, setDetail] = useState<Entry | null>(null)
  const [filters, setFilters] = useState<Filters>({})
  const [palet, setPalet] = useState(false)
  const [gepind, setGepind] = useState<Set<string>>(new Set())
  const [cursor, setCursor] = useState(0)
  const [sleepDoel, setSleepDoel] = useState<string | null>(null)
  const [conflictKeuze, setConflictKeuze] = useState<BijConflict>('versie')
  const [anderen, setAnderen] = useState<string[]>([])
  const bestandKiezer = useRef<HTMLInputElement>(null)
  const mapKiezer = useRef<HTMLInputElement>(null)
  const tabelRef = useRef<HTMLElement>(null)
  const sleepKolom = useRef<number | null>(null)

  const laden = useCallback(async (id: string) => {
    try {
      setFolder(await api.get<Folder>(`/api/nodes/${id}`))
      setFout(null)
    } catch (probleem) {
      setFolder(null)
      setFout(probleem instanceof ApiError ? probleem.message : 'Laden mislukt')
    }
  }, [])

  useEffect(() => {
    void api
      .get<{ office: boolean; maxUploadBytes: number }>('/api/features')
      .then((antwoord) => {
        setOfficeAan(antwoord.office)
        setMaxBytes(antwoord.maxUploadBytes)
      })
      .catch(() => setOfficeAan(false))
  }, [])

  useEffect(() => {
    if (location.pathname !== `/f/${folderId}`) history.pushState(null, '', `/f/${folderId}`)
    void laden(folderId)
  }, [folderId, laden])

  useEffect(() => {
    const terug = () => setFolderId(mapUitPad())
    addEventListener('popstate', terug)
    return () => removeEventListener('popstate', terug)
  }, [])

  useEffect(() => {
    if (zoekterm.trim().length < 2) {
      setTreffers(null)
      return
    }
    const timer = setTimeout(() => {
      void api
        .get<{ results: SearchResult[] }>(`/api/search?${alsQuery(zoekterm.trim(), filters)}`)
        .then((antwoord) => setTreffers(antwoord.results))
        .catch(() => setTreffers([]))
    }, 250)
    return () => clearTimeout(timer)
  }, [zoekterm, filters])

  // Welke items deze gebruiker heeft vastgezet, om de ster te kunnen vullen.
  useEffect(() => {
    void api
      .get<{ results: { id: string }[] }>('/api/favorites')
      .then((antwoord) => setGepind(new Set(antwoord.results.map((item) => item.id))))
      .catch(() => setGepind(new Set()))
  }, [])

  // Hartslag: laten weten dat ik hier kijk, en zien wie er nog meer is.
  useEffect(() => {
    if (folderId === 'root' && !folder) return

    const klop = () =>
      api
        .post<{ others: string[] }>(`/api/nodes/${folder?.node.id ?? folderId}/aanwezig`)
        .then((antwoord) => setAnderen(antwoord.others))
        .catch(() => setAnderen([]))

    void klop()
    const klok = setInterval(() => void klop(), 30_000)
    return () => clearInterval(klok)
  }, [folderId, folder])

  // Cmd+K opent het palet, waar je ook staat.
  useEffect(() => {
    const luister = (event: KeyboardEvent) => {
      if (event.key === 'k' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault()
        setPalet(true)
      }
    }
    addEventListener('keydown', luister)
    return () => removeEventListener('keydown', luister)
  }, [])

  const mag = (niveau: 'editor' | 'manager') =>
    folder?.node.level === 'manager' || (niveau === 'editor' && folder?.node.level === 'editor')

  async function probeer(actie: () => Promise<unknown>) {
    try {
      await actie()
      await laden(folderId)
      setFout(null)
    } catch (probleem) {
      setFout(probleem instanceof ApiError ? probleem.message : 'Actie mislukt')
    }
  }

  function nieuweMap() {
    const naam = prompt('Naam van de nieuwe map')
    if (naam) void probeer(() => api.post(`/api/nodes/${folderId}/folders`, { name: naam }))
  }

  function hernoem(entry: Entry) {
    const naam = prompt('Nieuwe naam', entry.name)
    if (naam && naam !== entry.name) {
      void probeer(() => api.patch(`/api/nodes/${entry.id}`, { name: naam }))
    }
  }

  function verwijder(entry: Entry) {
    if (confirm(`${entry.name} naar de prullenbak?`)) {
      void probeer(() => api.del(`/api/nodes/${entry.id}`))
    }
  }

  async function download(entry: Entry) {
    const { url } = await api.get<{ url: string }>(`/api/nodes/${entry.id}/download-url`)
    location.href = url
  }

  async function openen(entry: Entry) {
    // Een snelkoppeling volgen is gewone navigatie: of je er mag komen wordt
    // opnieuw getoetst, de wegwijzer zelf geeft niets.
    if (entry.kind === 'link') {
      if (!entry.target) {
        setFout('Deze snelkoppeling wijst naar iets wat er niet meer is.')
        return
      }
      setZoekterm('')
      if (entry.target.kind === 'folder') setFolderId(entry.target.id)
      else location.href = `/f/${folderId}`
      return
    }
    if (entry.kind === 'folder') {
      setZoekterm('')
      setFolderId(entry.id)
      return
    }
    if (officeAan && kantoorbestand(entry.name)) {
      location.href = `/bewerken/${entry.id}`
      return
    }
    if (bewerkbaar(entry)) {
      location.href = `/tekst/${entry.id}`
      return
    }
    if (!toonbaar(entry.mime)) {
      await download(entry)
      return
    }
    const { url } = await api.get<{ url: string }>(
      `/api/nodes/${entry.id}/download-url?inline=true`,
    )
    setDialoog({ soort: 'voorbeeld', entry, url })
  }

  const {
    taken,
    start: startUploads,
    pauzeer,
    hervat,
    staak,
    ruimOp,
    onderbroken,
    vergeetOnderbroken,
  } = useUploads(() => void laden(folderId))

  const uploaden = useCallback(
    (bestanden: FileList | File[], doel = folderId) => {
      let lijst = [...bestanden]
      if (!lijst.length) return

      // Wat toch geweigerd zou worden houden we hier tegen, zodat er geen uur
      // uploaden in gaat zitten dat op een 413 eindigt.
      if (maxBytes) {
        const teGroot = lijst.filter((bestand) => bestand.size > maxBytes)
        if (teGroot.length) {
          lijst = lijst.filter((bestand) => bestand.size <= maxBytes)
          setMelding(
            `${teGroot.length === 1 ? teGroot[0]!.name : `${teGroot.length} bestanden`} ` +
              `${teGroot.length === 1 ? 'is' : 'zijn'} groter dan de limiet van ${grootte(maxBytes)} en ` +
              `${teGroot.length === 1 ? 'wordt' : 'worden'} niet geupload.`,
          )
        }
        if (!lijst.length) return
      }

      // Een mapupload levert bestanden met een relatief pad; die mappen maken we
      // aan voordat het bestand erin gaat.
      const mapVoorPad = new Map<string, Promise<string>>([['', Promise.resolve(doel)]])
      const zorgVoorMap = (pad: string): Promise<string> => {
        const bestaand = mapVoorPad.get(pad)
        if (bestaand) return bestaand

        const stukken = pad.split('/')
        const naam = stukken.pop()!
        const gemaakt = zorgVoorMap(stukken.join('/')).then(async (ouderId) => {
          try {
            const { node } = await api.post<{ node: { id: string } }>(
              `/api/nodes/${ouderId}/folders`,
              { name: naam },
            )
            return node.id
          } catch {
            // Bestaat de map al, dan zoeken we hem gewoon op.
            const inhoud = await api.get<Folder>(`/api/nodes/${ouderId}`)
            const gevonden = inhoud.children.find((k) => k.name === naam && k.kind === 'folder')
            if (!gevonden) throw new Error(`map ${naam} kon niet worden aangemaakt`)
            return gevonden.id
          }
        })
        mapVoorPad.set(pad, gemaakt)
        return gemaakt
      }

      void Promise.all(
        lijst.map(async (bestand) => {
          const relatief =
            (bestand as File & { webkitRelativePath?: string }).webkitRelativePath ?? ''
          const map = relatief.includes('/') ? relatief.slice(0, relatief.lastIndexOf('/')) : ''
          return { bestand, doelId: await zorgVoorMap(map) }
        }),
      )
        .then((klaar) => startUploads(klaar, conflictKeuze))
        .catch((probleem: Error) => setFout(probleem.message))
    },
    [folderId, conflictKeuze, maxBytes, startUploads],
  )

  // Plakken uit het klembord: een schermafdruk of een gekopieerd bestand komt
  // zo binnen zonder eerst opgeslagen te hoeven worden.
  useEffect(() => {
    const plakken = (event: ClipboardEvent) => {
      const doel = event.target as HTMLElement | null
      if (doel?.tagName === 'INPUT' || doel?.tagName === 'TEXTAREA') return

      const bestanden = [...(event.clipboardData?.files ?? [])]
      if (!bestanden.length || !mag('editor')) return
      event.preventDefault()
      uploaden(bestanden)
    }
    addEventListener('paste', plakken)
    return () => removeEventListener('paste', plakken)
  })

  function loslaten(event: DragEvent, doelId?: string) {
    event.preventDefault()
    event.stopPropagation()
    setSleept(false)
    setSleepDoel(null)
    if (mag('editor')) uploaden(event.dataTransfer.files, doelId ?? folderId)
  }

  const kinderen = folder?.children ?? []
  const mappen = kinderen.filter((k) => k.kind === 'folder').length
  const bestanden = kinderen.length - mappen
  const omvang = kinderen.reduce((totaal, k) => totaal + (k.size ?? 0), 0)
  const huidigeNaam = folder?.node.name || 'Alle bestanden'

  const { voorkeur, zet: zetWeergave } = useWeergave(folderId, kinderen)
  const zichtbareKolommen = voorkeur.kolommen

  /** De kolomweergave laat je door de boom lopen; de rest van de pagina volgt. */
  const setDetailMap = (id: string) => setFolderId(id)

  const rijen: Entry[] = treffers
    ? treffers.map((t) =>
        alsEntry({ id: t.id, kind: t.kind, name: t.name, size: t.size, mime: t.mime }),
      )
    : sorteer(kinderen, voorkeur)

  const { gekozen, klik, wis, kop, zet } = useSelectie(
    folderId,
    rijen.map((rij) => rij.id),
  )

  const kaders = useCallback(
    () =>
      [...(tabelRef.current?.querySelectorAll<HTMLElement>('tr[data-id]') ?? [])].map((rij) => ({
        id: rij.dataset.id!,
        kader: rij.getBoundingClientRect(),
      })),
    [],
  )

  const sleepSelectie = useCallback(
    (ids: string[], erbij: boolean) => zet(new Set(erbij ? [...gekozen, ...ids] : ids)),
    [gekozen, zet],
  )

  /** Voert een bulkactie uit en vertelt per knoop wat er wel en niet lukte. */
  async function bulk(pad: string, extraVelden: object, werkwoord: string) {
    setFout(null)
    try {
      const { results } = await api.post<{ results: BulkUitkomst[] }>(pad, {
        ids: [...gekozen],
        ...extraVelden,
      })
      setMelding(bulkSamenvatting(results, werkwoord))
      wis()
      setDialoog(null)
      await laden(folderId)
    } catch (probleem) {
      setFout(probleem instanceof ApiError ? probleem.message : 'Actie mislukt')
    }
  }

  async function zipSelectie() {
    setFout(null)
    try {
      const { url } = await api.post<{ url: string }>('/api/downloads/zip', {
        ids: [...gekozen],
        name: huidigeNaam === 'Alle bestanden' ? 'kluis' : huidigeNaam,
      })
      location.href = url
    } catch (probleem) {
      setFout(probleem instanceof ApiError ? probleem.message : 'Zip maken mislukt')
    }
  }

  /** Vastzetten of losmaken; de ster in de lijst schakelt tussen die twee. */
  async function pin(entry: Entry) {
    const stond = gepind.has(entry.id)
    const nieuw = new Set(gepind)
    if (stond) nieuw.delete(entry.id)
    else nieuw.add(entry.id)
    setGepind(nieuw)

    try {
      if (stond) await api.del(`/api/favorites/${entry.id}`)
      else await api.put(`/api/favorites/${entry.id}`)
    } catch (probleem) {
      setGepind(gepind)
      setFout(probleem instanceof ApiError ? probleem.message : 'Vastzetten mislukt')
    }
  }

  /**
   * Een map terugzetten naar hoe hij op een moment was. Wat er sindsdien bij is
   * gekomen gaat naar de prullenbak, dus dat vertellen we voordat het gebeurt.
   */
  function terugNaar(entry: Entry) {
    const antwoord = prompt(
      `Naar welk moment wil je ${entry.name} terugzetten?\n` +
        'Vul een datum in als 2026-08-01. Wat er daarna is bijgekomen gaat naar de prullenbak.',
    )
    if (!antwoord) return

    const moment = new Date(antwoord)
    if (Number.isNaN(moment.getTime())) {
      setFout('Dat is geen geldige datum.')
      return
    }

    void api
      .post<{ restored: number; trashed: number; versions: number }>(
        `/api/nodes/${entry.id}/terug-naar`,
        { moment: moment.toISOString() },
      )
      .then((uitkomst) => {
        setMelding(
          `${uitkomst.restored} teruggehaald, ${uitkomst.trashed} naar de prullenbak, ` +
            `${uitkomst.versions} bestanden op een oudere versie gezet.`,
        )
        return laden(folderId)
      })
      .catch((probleem: unknown) =>
        setFout(probleem instanceof ApiError ? probleem.message : 'Terugzetten mislukt'),
      )
  }

  function verwijderSelectie() {
    if (confirm(`${gekozen.size} items naar de prullenbak?`)) {
      void bulk('/api/bulk/trash', {}, 'naar de prullenbak')
    }
  }

  // Pijltjes lopen door de lijst, Enter opent, Backspace gaat een niveau
  // omhoog. Niet terwijl je in een veld typt of er een venster openstaat.
  useEffect(() => {
    const luister = (event: KeyboardEvent) => {
      const doel = event.target as HTMLElement | null
      if (doel?.tagName === 'INPUT' || doel?.tagName === 'TEXTAREA') return
      if (document.querySelector('dialog[open]')) return

      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        setCursor((i) => {
          const volgende = Math.min(Math.max(i + (event.key === 'ArrowDown' ? 1 : -1), 0), rijen.length - 1)
          document
            .querySelector(`tr[data-id="${rijen[volgende]?.id}"]`)
            ?.scrollIntoView({ block: 'nearest' })
          return volgende
        })
      }
      if (event.key === 'Enter' && rijen[cursor]) {
        event.preventDefault()
        void openen(rijen[cursor])
      }
      if (event.key === 'Backspace' && folder?.node.parentId) {
        event.preventDefault()
        setFolderId(folder.node.parentId)
      }
    }
    addEventListener('keydown', luister)
    return () => removeEventListener('keydown', luister)
  })

  const gekozenRijen = rijen.filter((rij) => gekozen.has(rij.id))
  const gezetteLabels = new Set(gekozenRijen.flatMap((rij) => rij.tags.map((tag) => tag.id)))

  // Welke kolom hoort bij welke sortering, zodat een klik op de kop hetzelfde
  // doet als de keuze in het menu.
  const SORTEERBAAR: Partial<Record<Kolom, 'grootte' | 'datum' | 'eigenaar'>> = {
    grootte: 'grootte',
    gewijzigd: 'datum',
    eigenaar: 'eigenaar',
  }
  const sorteersleutel = zichtbareKolommen.find(
    (kolom) => SORTEERBAAR[kolom] === voorkeur.sorteer,
  )

  function sorteerOp(kolom: Kolom) {
    const sleutel = SORTEERBAAR[kolom]
    if (!sleutel) return
    zetWeergave(
      voorkeur.sorteer === sleutel
        ? { oplopend: !voorkeur.oplopend }
        : { sorteer: sleutel, oplopend: true },
    )
  }

  function verplaatsKolom(naar: number) {
    const van = sleepKolom.current
    if (van === null || van === naar) return
    const volgorde = [...voorkeur.kolommen]
    volgorde.splice(naar, 0, ...volgorde.splice(van, 1))
    sleepKolom.current = null
    zetWeergave({ kolommen: volgorde })
  }

  function beginBreedte(event: React.PointerEvent, kolom: Kolom) {
    event.preventDefault()
    const kop = (event.target as HTMLElement).closest('th')!
    const begin = event.clientX
    const start = kop.getBoundingClientRect().width

    const beweeg = (e: PointerEvent) => {
      kop.style.width = `${Math.max(70, start + e.clientX - begin)}px`
    }
    const los = (e: PointerEvent) => {
      removeEventListener('pointermove', beweeg)
      removeEventListener('pointerup', los)
      zetWeergave({
        breedtes: { ...voorkeur.breedtes, [kolom]: Math.max(70, start + e.clientX - begin) },
      })
    }
    addEventListener('pointermove', beweeg)
    addEventListener('pointerup', los)
  }

  function cel(entry: Entry, kolom: Kolom, pad: string | null) {
    switch (kolom) {
      case 'toegang':
        return entry.level ? (
          <span className="chip">{entry.level}</span>
        ) : (
          <span className="merkje-grijs">doorgang</span>
        )
      case 'grootte':
        return entry.size === null ? '' : grootte(entry.size)
      case 'gewijzigd':
        return pad ?? opgemaakt.format(new Date(entry.updatedAt))
      case 'eigenaar':
        return entry.owner ?? ''
      case 'labels':
        return entry.tags.map((tag) => (
          <span key={tag.id} className={`label ${tag.color}`}>
            {tag.name}
          </span>
        ))
    }
  }

  return (
    <Schil
      user={user}
      actief="bestanden"
      kruimel={huidigeNaam}
      zoekterm={zoekterm}
      onZoek={setZoekterm}
      onGaNaar={(id) => {
        setZoekterm('')
        setFolderId(id)
      }}
      huidigeMap={folder?.node.id}
    >
      {fout && <p className="fout">{fout}</p>}
      {melding && (
        <p className="melding">
          {melding}
          <button className="tekstknop" onClick={() => setMelding(null)}>
            Sluiten
          </button>
        </p>
      )}

      {treffers ? (
        <div className="paginakop">
          <div>
            <h1>Zoekresultaten</h1>
            <p>
              {treffers.length} {treffers.length === 1 ? 'resultaat' : 'resultaten'} voor{' '}
              {zoekterm.trim()}, alleen wat je mag zien.
            </p>
          </div>
          <div className="acties">
            <button className="knop" onClick={() => setZoekterm('')}>
              Terug naar de map
            </button>
          </div>
        </div>
      ) : (
        <>
          <Kruimels pad={folder?.path ?? []} onGaNaar={setFolderId} />

          <div className="paginakop">
            <div>
              <h1>{huidigeNaam}</h1>
              <p>
                {folder?.node.level
                  ? `Je hebt hier ${folder.node.level}-rechten.`
                  : 'Doorgangsmap: je ziet alleen wat verderop met je gedeeld is.'}
              </p>
            </div>
            {mag('editor') && (
              <div className="acties">
                <button className="knop donker" onClick={nieuweMap}>
                  <IcoonNieuweMap size={16} />
                  Nieuwe map
                </button>
                <button className="knop" onClick={() => bestandKiezer.current?.click()}>
                  <IcoonUpload size={16} />
                  Bestanden
                </button>
                <button className="knop" onClick={() => mapKiezer.current?.click()}>
                  <IcoonMap size={16} />
                  Map uploaden
                </button>
                <button className="knop" onClick={() => setDialoog({ soort: 'vanurl' })}>
                  <IcoonDownload size={16} />
                  Van een URL
                </button>
                <label className="conflictkeuze">
                  Bestaat al
                  <select
                    value={conflictKeuze}
                    aria-label="Als het bestand al bestaat"
                    onChange={(e) => setConflictKeuze(e.target.value as BijConflict)}
                  >
                    <option value="versie">nieuwe versie</option>
                    <option value="hernoemen">ernaast zetten</option>
                    <option value="overslaan">overslaan</option>
                  </select>
                </label>
              </div>
            )}
          </div>
        </>
      )}

      {treffers && (
        <Zoekfilters
          filters={filters}
          zet={setFilters}
          term={zoekterm.trim()}
          huidigeMap={folder?.node.id ?? 'root'}
          mapnaam={huidigeNaam}
        />
      )}

      <input
        ref={bestandKiezer}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files) uploaden(e.target.files)
          e.target.value = ''
        }}
      />
      <input
        ref={mapKiezer}
        type="file"
        multiple
        hidden
        // webkitdirectory staat niet in de React-typings maar werkt in elke
        // browser die mapupload ondersteunt.
        {...{ webkitdirectory: '' }}
        onChange={(e) => {
          if (e.target.files) uploaden(e.target.files)
          e.target.value = ''
        }}
      />

      {!treffers && !bandWeg && mag('editor') && (
        <section className="band">
          <header>
            <h2>Aan de slag in deze map</h2>
            <button
              onClick={() => {
                localStorage.setItem(BAND_WEG, 'ja')
                setBandWeg(true)
              }}
            >
              Verbergen
            </button>
          </header>
          <div className="tegels">
            <button className="tegel" onClick={() => bestandKiezer.current?.click()}>
              <IcoonPijlRechts size={15} className="pijl" />
              <span className="icoontegel blauw">
                <DuoUpload size={20} />
              </span>
              <h3>Bestanden toevoegen</h3>
              <p>Slepen kan ook. Een onderbroken upload gaat verder waar hij bleef.</p>
            </button>
            <button className="tegel" onClick={nieuweMap}>
              <IcoonPijlRechts size={15} className="pijl" />
              <span className="icoontegel groen">
                <DuoNieuweMap size={20} />
              </span>
              <h3>Map maken</h3>
              <p>Rechten op een map gelden voor alles wat eronder staat.</p>
            </button>
            <button
              className="tegel"
              onClick={() =>
                folder &&
                setDialoog({
                  soort: 'delen',
                  entry: alsEntry({
                    id: folder.node.id,
                    kind: 'folder',
                    name: huidigeNaam,
                    level: folder.node.level,
                  }),
                })
              }
            >
              <IcoonPijlRechts size={15} className="pijl" />
              <span className="icoontegel roze">
                <DuoDelen size={20} />
              </span>
              <h3>Deze map delen</h3>
              <p>Een link met wachtwoord, vervaldatum en een limiet op downloads.</p>
            </button>
            <a className="tegel" href="/instellingen">
              <IcoonPijlRechts size={15} className="pijl" />
              <span className="icoontegel amber">
                <DuoSleutel size={20} />
              </span>
              <h3>Koppelen met je verkenner</h3>
              <p>Via WebDAV werken Verkenner, Cyberduck en rclone rechtstreeks.</p>
            </a>
          </div>
        </section>
      )}

      {!treffers && (
        <>
          <div className="strook">
            <div>
              <span className="icoontegel blauw" style={{ margin: 0 }}>
                <DuoMap size={20} />
              </span>
              <div>
                <div className="label">Mappen</div>
                <div className="waarde">{mappen}</div>
              </div>
            </div>
            <div>
              <span className="icoontegel groen" style={{ margin: 0 }}>
                <DuoBestand size={20} />
              </span>
              <div>
                <div className="label">Bestanden</div>
                <div className="waarde">{bestanden}</div>
              </div>
            </div>
            <div>
              <span className="icoontegel amber" style={{ margin: 0 }}>
                <DuoOpslag size={20} />
              </span>
              <div>
                <div className="label">
                  Omvang <IcoonInfo />
                </div>
                <div className="waarde">{omvang === 0 ? '0 B' : grootte(omvang)}</div>
              </div>
            </div>
            <div>
              <span className="icoontegel roze" style={{ margin: 0 }}>
                <DuoSchild size={20} />
              </span>
              <div>
                <div className="label">Jouw recht</div>
                <div className="waarde">{folder?.node.level ?? 'doorgang'}</div>
              </div>
            </div>
          </div>
          <p className="voetnoot">
            De omvang telt wat er in deze map staat, niet wat er in de submappen zit.
          </p>
        </>
      )}

      <div className={`werkgebied${detail ? ' met-detail' : ''}`}>
        <section
          className={`paneel${voorkeur.modus === 'compact' ? ' krap' : ''}`}
          onDragOver={(e) => {
            e.preventDefault()
            setSleept(true)
          }}
          onDragLeave={() => setSleept(false)}
          onDrop={loslaten}
        >
          <header>
            <h2>{treffers ? 'Gevonden' : 'Inhoud'}</h2>
            <span className="rek" />
            {anderen.length > 0 && (
              <span className="bol aan" title="Kijkt nu ook in deze map">
                {anderen.join(', ')}
              </span>
            )}
            {!treffers && <Weergavebalk voorkeur={voorkeur} zet={zetWeergave} />}
          </header>

          {voorkeur.modus === 'kolommen' && !treffers ? (
            <Kolomweergave
              begin={folderId}
              onOpenBestand={(entry) => void openen(entry)}
              onKiesMap={setDetailMap}
            />
          ) : voorkeur.modus === 'raster' || voorkeur.modus === 'galerij' ? (
            <div ref={(el) => { tabelRef.current = el }}>
              <Raster
                kinderen={rijen}
                galerij={voorkeur.modus === 'galerij'}
                gekozen={gekozen}
                onKlik={klik}
                onOpen={(entry) => void openen(entry)}
              />
            </div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th className="vink">
                    <input
                      type="checkbox"
                      aria-label="Alles in deze map"
                      checked={rijen.length > 0 && gekozen.size === rijen.length}
                      ref={(el) => {
                        if (el) el.indeterminate = gekozen.size > 0 && gekozen.size < rijen.length
                      }}
                      onChange={(e) => kop(e.target.checked)}
                    />
                  </th>
                  <th>Naam</th>
                  {zichtbareKolommen.map((kolom, index) => (
                    <th
                      key={kolom}
                      draggable
                      style={voorkeur.breedtes[kolom] ? { width: voorkeur.breedtes[kolom] } : undefined}
                      onDragStart={() => (sleepKolom.current = index)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => verplaatsKolom(index)}
                    >
                      <button className="sorteerkop" onClick={() => sorteerOp(kolom)}>
                        {kolom === 'gewijzigd' && treffers
                          ? 'Pad'
                          : KOLOMMEN.find((k) => k.sleutel === kolom)!.naam}
                        {sorteersleutel === kolom && (
                          <span className="pijltje">{voorkeur.oplopend ? '↑' : '↓'}</span>
                        )}
                      </button>
                      <span
                        className="greep"
                        role="separator"
                        aria-label="Kolombreedte"
                        onPointerDown={(e) => beginBreedte(e, kolom)}
                      />
                    </th>
                  ))}
                  <th />
                </tr>
              </thead>
              <tbody ref={(el) => { tabelRef.current = el }}>
                {rijen.map((entry, index) => (
                  <tr
                    key={entry.id}
                    data-id={entry.id}
                    className={[
                      gekozen.has(entry.id) ? 'gekozen' : '',
                      index === cursor ? 'onder-cursor' : '',
                      sleepDoel === entry.id ? 'sleepdoel' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    onDragOver={
                      entry.kind === 'folder'
                        ? (e) => {
                            e.preventDefault()
                            e.stopPropagation()
                            setSleepDoel(entry.id)
                          }
                        : undefined
                    }
                    onDragLeave={entry.kind === 'folder' ? () => setSleepDoel(null) : undefined}
                    onDrop={entry.kind === 'folder' ? (e) => loslaten(e, entry.id) : undefined}
                  >
                    <td className="vink">
                      <input
                        type="checkbox"
                        aria-label={entry.name}
                        checked={gekozen.has(entry.id)}
                        onClick={(e) => klik(e, entry.id)}
                        onChange={() => undefined}
                      />
                    </td>
                    <td className="naam">
                      <button onClick={() => void openen(entry)}>
                        {entry.icon ? (
                          <span className={`teken${entry.color ? ` ${entry.color}` : ''}`}>
                            {entry.icon}
                          </span>
                        ) : entry.kind === 'link' ? (
                          <IcoonSnelkoppeling size={17} className={entry.color ?? undefined} />
                        ) : entry.kind === 'folder' ? (
                          <IcoonMap size={17} className={entry.color ?? undefined} />
                        ) : (
                          <IcoonBestand size={17} />
                        )}
                        {entry.name}
                        {entry.target && (
                          <span className="merkje-grijs">naar {entry.target.name}</span>
                        )}
                      </button>
                      {entry.state === 'bezig' && (
                        <span className="merkje-grijs" title="Voorbeeld en zoekindex worden gemaakt">
                          verwerken
                        </span>
                      )}
                      {entry.state === 'besmet' && <span className="merkje-rood">besmet</span>}
                      {treffers?.[index]?.fragment && (
                        <Fragment tekst={treffers[index]!.fragment!} />
                      )}
                      <button
                        className={`ster${gepind.has(entry.id) ? ' aan' : ''}`}
                        aria-label={gepind.has(entry.id) ? 'Losmaken' : 'Vastzetten'}
                        aria-pressed={gepind.has(entry.id)}
                        onClick={() => void pin(entry)}
                      >
                        <IcoonSter size={14} gevuld={gepind.has(entry.id)} />
                      </button>
                    </td>
                    {zichtbareKolommen.map((kolom) => (
                      <td key={kolom} className={kolom === 'toegang' ? undefined : 'grijs'}>
                        {cel(entry, kolom, treffers ? (treffers[index]?.path ?? null) : null)}
                      </td>
                    ))}
                    <td className="gereedschap">
                      {treffers && treffers[index]?.parentId && (
                        <button
                          className="tekstknop"
                          onClick={() => {
                            const doel = treffers[index]!.parentId!
                            setZoekterm('')
                            setFolderId(doel)
                            setCursor(0)
                          }}
                        >
                          Naar de map
                        </button>
                      )}
                      <button className="tekstknop" onClick={() => setDetail(entry)}>
                        Details
                      </button>
                      {bewerkbaar(entry) && mag('editor') && (
                        <button
                          className="tekstknop"
                          onClick={() => (location.href = `/tekst/${entry.id}`)}
                        >
                          Bewerken
                        </button>
                      )}
                      {entry.kind === 'file' && /\.zip$/i.test(entry.name) && mag('editor') && (
                        <button
                          className="tekstknop"
                          onClick={() =>
                            void probeer(() => api.post(`/api/nodes/${entry.id}/uitpakken`))
                          }
                        >
                          Uitpakken
                        </button>
                      )}
                      {entry.kind === 'file' && (
                        <>
                          <button className="tekstknop" onClick={() => void download(entry)}>
                            Downloaden
                          </button>
                          <button
                            className="tekstknop"
                            onClick={() => setDialoog({ soort: 'versies', entry })}
                          >
                            Versies
                          </button>
                        </>
                      )}
                      {!treffers && mag('editor') && (
                        <>
                          <button
                            className="tekstknop"
                            onClick={() => setDialoog({ soort: 'delen', entry })}
                          >
                            Delen
                          </button>
                          <button className="tekstknop" onClick={() => hernoem(entry)}>
                            Hernoemen
                          </button>
                          {entry.kind === 'folder' && (
                            <button
                              className="tekstknop"
                              onClick={() => setDialoog({ soort: 'uiterlijk', entry })}
                            >
                              Uiterlijk
                            </button>
                          )}
                          <button className="tekstknop" onClick={() => verwijder(entry)}>
                            Verwijderen
                          </button>
                        </>
                      )}
                      {!treffers && mag('manager') && entry.kind !== 'link' && (
                        <button
                          className="tekstknop"
                          onClick={() => setDialoog({ soort: 'rechten', entry })}
                        >
                          Rechten
                        </button>
                      )}
                      {!treffers && mag('manager') && entry.kind === 'folder' && (
                        <button className="tekstknop" onClick={() => terugNaar(entry)}>
                          Terug naar
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {rijen.length === 0 && voorkeur.modus !== 'kolommen' && (
            <p className="leeg">{treffers ? 'Niets gevonden.' : 'Deze map is leeg.'}</p>
          )}

          <Sleepkader vlak={tabelRef} rijen={kaders} onSelectie={sleepSelectie} />

          {!treffers && mag('editor') && (
            <div className="paneelvoet">
              <div>
                <h3>
                  {sleept ? `Laat los om te uploaden naar ${huidigeNaam}` : 'Slepen werkt ook'}
                </h3>
                <p>
                  Laat bestanden of een hele map los op deze tabel. Mappen worden aangemaakt zoals
                  ze op je schijf staan.
                </p>
              </div>
              <button className="knop" onClick={() => mapKiezer.current?.click()}>
                Map kiezen
              </button>
            </div>
          )}
        </section>

        {detail && <Detail entry={detail} onSluit={() => setDetail(null)} />}
      </div>

      <Wachtrij taken={taken} pauzeer={pauzeer} hervat={hervat} staak={staak} ruimOp={ruimOp} />

      {onderbroken.length > 0 && (
        <p className="melding">
          Er stonden nog {onderbroken.length} uploads open toen je wegging
          {onderbroken.length <= 3 ? ` (${onderbroken.map((o) => o.naam).join(', ')})` : ''}. Kies
          ze opnieuw en ze gaan verder waar ze bleven.
          <button className="tekstknop" onClick={vergeetOnderbroken}>
            Sluiten
          </button>
        </p>
      )}

      <p className="voetnoot" style={{ margin: '18px 0 0' }}>
        Aangemeld als {user.displayName}.{' '}
        <button
          className="tekstknop blauw"
          onClick={() => void api.post('/api/auth/logout').then(onLoggedOut)}
        >
          Afmelden
        </button>
      </p>

      {gekozen.size > 0 && (
        <div className="actiebalk" role="toolbar" aria-label="Acties op de selectie">
          <span className="telling">
            {gekozen.size} {gekozen.size === 1 ? 'item' : 'items'} gekozen
          </span>
          <button className="knop" onClick={() => void zipSelectie()}>
            Downloaden als zip
          </button>
          {!treffers && mag('editor') && (
            <>
              <button className="knop" onClick={() => setDialoog({ soort: 'verplaats' })}>
                Verplaatsen
              </button>
              <button className="knop" onClick={() => setDialoog({ soort: 'kopieer' })}>
                Kopieren
              </button>
              <button className="knop" onClick={() => setDialoog({ soort: 'patroon' })}>
                Hernoemen
              </button>
              <button className="knop rood" onClick={verwijderSelectie}>
                Verwijderen
              </button>
            </>
          )}
          <button className="knop" onClick={() => setDialoog({ soort: 'labels' })}>
            Labelen
          </button>
          <span className="rek" />
          <button className="tekstknop" onClick={wis}>
            Wissen (Esc)
          </button>
        </div>
      )}

      {dialoog?.soort === 'verplaats' && (
        <Dialog title={`${gekozen.size} items verplaatsen`} onClose={() => setDialoog(null)}>
          <Mapkiezer
            begin={folderId}
            verboden={gekozen}
            actie="Verplaatsen"
            onKies={(targetId) => void bulk('/api/bulk/move', { targetId }, 'verplaatst')}
          />
        </Dialog>
      )}
      {dialoog?.soort === 'kopieer' && (
        <Dialog title={`${gekozen.size} items kopieren`} onClose={() => setDialoog(null)}>
          <Mapkiezer
            begin={folderId}
            verboden={gekozen}
            actie="Kopieren"
            onKies={(targetId) => void bulk('/api/bulk/copy', { targetId }, 'gekopieerd')}
          />
        </Dialog>
      )}
      {dialoog?.soort === 'patroon' && (
        <Dialog title={`${gekozen.size} items hernoemen`} onClose={() => setDialoog(null)}>
          <Patroon
            namen={gekozenRijen.map((rij) => rij.name)}
            onHernoem={(pattern) => void bulk('/api/bulk/rename', { pattern }, 'hernoemd')}
          />
        </Dialog>
      )}
      {dialoog?.soort === 'labels' && (
        <Dialog title="Labelen" onClose={() => setDialoog(null)}>
          <Labels
            ids={[...gekozen]}
            alGezet={gezetteLabels}
            onKlaar={() => void laden(folderId)}
          />
        </Dialog>
      )}

      {palet && (
        <Palet
          acties={[
            { naam: 'Nieuwe map', hint: 'in deze map', doe: nieuweMap },
            {
              naam: 'Bestanden uploaden',
              hint: 'in deze map',
              doe: () => bestandKiezer.current?.click(),
            },
            {
              naam: 'Snelkoppeling maken',
              hint: 'wegwijzer naar elders',
              doe: () => setDialoog({ soort: 'snelkoppeling' }),
            },
            { naam: 'Recent en favorieten', hint: 'pagina', doe: () => (location.href = '/recent') },
            { naam: 'Prullenbak', hint: 'pagina', doe: () => (location.href = '/prullenbak') },
            { naam: 'Gedeelde links', hint: 'pagina', doe: () => (location.href = '/links') },
          ]}
          onGaNaar={(treffer) => {
            setZoekterm('')
            setFolderId(treffer.kind === 'folder' ? treffer.id : (treffer.parentId ?? 'root'))
          }}
          onSluit={() => setPalet(false)}
        />
      )}

      {dialoog?.soort === 'vanurl' && (
        <Dialog title="Ophalen van een URL" onClose={() => setDialoog(null)}>
          <VanUrl
            folderId={folderId}
            onKlaar={(naam) => {
              setDialoog(null)
              setMelding(`${naam} is opgehaald.`)
              void laden(folderId)
            }}
          />
        </Dialog>
      )}

      {dialoog?.soort === 'snelkoppeling' && (
        <Dialog title="Snelkoppeling maken" onClose={() => setDialoog(null)}>
          <Mapkiezer
            begin="root"
            verboden={new Set()}
            actie="Wegwijzer hierheen"
            onKies={(targetId) =>
              void probeer(() =>
                api.post(`/api/nodes/${folderId}/links`, { targetId }),
              ).then(() => setDialoog(null))
            }
          />
        </Dialog>
      )}

      {dialoog?.soort === 'uiterlijk' && (
        <Dialog title={`Uiterlijk van ${dialoog.entry.name}`} onClose={() => setDialoog(null)}>
          <Uiterlijk
            entry={dialoog.entry}
            onKlaar={() => {
              setDialoog(null)
              void laden(folderId)
            }}
          />
        </Dialog>
      )}

      {dialoog?.soort === 'delen' && (
        <Dialog title={`Delen: ${dialoog.entry.name}`} onClose={() => setDialoog(null)}>
          <Delen entry={dialoog.entry} />
        </Dialog>
      )}
      {dialoog?.soort === 'rechten' && (
        <Dialog title={`Rechten op ${dialoog.entry.name}`} onClose={() => setDialoog(null)}>
          <Rechten nodeId={dialoog.entry.id} />
        </Dialog>
      )}
      {dialoog?.soort === 'versies' && (
        <Dialog title={`Versies van ${dialoog.entry.name}`} onClose={() => setDialoog(null)}>
          <Versies
            nodeId={dialoog.entry.id}
            onTeruggezet={() => {
              setDialoog(null)
              void laden(folderId)
            }}
          />
        </Dialog>
      )}
      {dialoog?.soort === 'voorbeeld' && (
        <Dialog title={dialoog.entry.name} onClose={() => setDialoog(null)}>
          <Voorbeeld entry={dialoog.entry} url={dialoog.url} />
        </Dialog>
      )}
    </Schil>
  )
}

/**
 * Hernoemen volgens een patroon, met de nieuwe namen ernaast. Zonder die
 * voorvertoning is dit een knop waarvan niemand durft te raden wat hij doet.
 */
function Patroon({ namen, onHernoem }: { namen: string[]; onHernoem: (patroon: string) => void }) {
  const [patroon, setPatroon] = useState('{naam}')
  const breedte = String(namen.length).length

  return (
    <div className="patroon">
      <label>
        Patroon
        <input value={patroon} maxLength={200} onChange={(e) => setPatroon(e.target.value)} />
      </label>
      <p className="uitleg">
        <code>{'{n}'}</code> volgnummer, <code>{'{naam}'}</code> de oude naam zonder extensie,{' '}
        <code>{'{ext}'}</code> de extensie. Laat je de extensie weg, dan blijft de oude staan.
      </p>

      <table className="voorvertoning">
        <tbody>
          {namen.slice(0, 8).map((naam, index) => (
            <tr key={naam}>
              <td className="grijs">{naam}</td>
              <td>{applyPattern(patroon, naam, index, breedte)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {namen.length > 8 && <p className="voetnoot">En nog {namen.length - 8}.</p>}

      <button className="knop donker" onClick={() => onHernoem(patroon)}>
        Hernoemen
      </button>
    </div>
  )
}

/** Een bestand ophalen dat de gebruiker alleen als adres heeft. */
function VanUrl({ folderId, onKlaar }: { folderId: string; onKlaar: (naam: string) => void }) {
  const [url, setUrl] = useState('')
  const [naam, setNaam] = useState('')
  const [bezig, setBezig] = useState(false)
  const [fout, setFout] = useState<string | null>(null)

  async function haal() {
    setBezig(true)
    setFout(null)
    try {
      const antwoord = await api.post<{ node: { name: string } }>(
        `/api/nodes/${folderId}/ophalen`,
        { url, ...(naam ? { name: naam } : {}) },
      )
      onKlaar(antwoord.node.name)
    } catch (probleem) {
      setFout(probleem instanceof ApiError ? probleem.message : 'Ophalen mislukt')
    } finally {
      setBezig(false)
    }
  }

  return (
    <div>
      {fout && <p className="fout">{fout}</p>}
      <p className="uitleg">
        De server haalt het bestand zelf op. Alleen https, en alleen adressen buiten dit netwerk.
      </p>
      <label className="veld">
        <span>Adres</span>
        <input
          value={url}
          placeholder="https://voorbeeld.nl/rapport.pdf"
          onChange={(e) => setUrl(e.target.value)}
        />
      </label>
      <label className="veld">
        <span>Naam (leeg laten om die van de server te gebruiken)</span>
        <input value={naam} onChange={(e) => setNaam(e.target.value)} />
      </label>
      <button className="knop donker" disabled={!url || bezig} onClick={() => void haal()}>
        {bezig ? 'Bezig met ophalen' : 'Ophalen'}
      </button>
    </div>
  )
}

function Voorbeeld({ entry, url }: { entry: Entry; url: string }) {
  const type = entry.mime?.split(';')[0]?.trim() ?? ''

  if (type.startsWith('image/')) return <img className="voorbeeld" src={url} alt={entry.name} />
  if (type.startsWith('video/')) return <video className="voorbeeld" src={url} controls />
  if (type.startsWith('audio/')) return <audio src={url} controls />
  return <iframe className="voorbeeld" src={url} title={entry.name} sandbox="" />
}
