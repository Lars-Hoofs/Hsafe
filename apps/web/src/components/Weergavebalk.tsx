import { useEffect, useRef, useState } from 'react'
import {
  IcoonGalerij,
  IcoonKolommen,
  IcoonLijst,
  IcoonLijstCompact,
  IcoonRaster,
  IcoonSchuif,
} from './Icons.js'
import { KOLOMMEN, type Kolom, type Modus, type Sorteer, type Voorkeur } from './weergave.js'

const MODI: { sleutel: Modus; naam: string; Icoon: typeof IcoonLijst }[] = [
  { sleutel: 'lijst', naam: 'Lijst', Icoon: IcoonLijst },
  { sleutel: 'compact', naam: 'Compact', Icoon: IcoonLijstCompact },
  { sleutel: 'raster', naam: 'Raster', Icoon: IcoonRaster },
  { sleutel: 'galerij', naam: 'Galerij', Icoon: IcoonGalerij },
  { sleutel: 'kolommen', naam: 'Kolommen', Icoon: IcoonKolommen },
]

const SORTERINGEN: { sleutel: Sorteer; naam: string }[] = [
  { sleutel: 'naam', naam: 'Naam' },
  { sleutel: 'grootte', naam: 'Grootte' },
  { sleutel: 'datum', naam: 'Gewijzigd' },
  { sleutel: 'type', naam: 'Type' },
  { sleutel: 'eigenaar', naam: 'Eigenaar' },
]

export function Weergavebalk({
  voorkeur,
  zet,
}: {
  voorkeur: Voorkeur
  zet: (verandering: Partial<Voorkeur>) => void
}) {
  const [open, setOpen] = useState(false)
  const menu = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const buiten = (event: MouseEvent) => {
      if (!menu.current?.contains(event.target as Node)) setOpen(false)
    }
    addEventListener('mousedown', buiten)
    return () => removeEventListener('mousedown', buiten)
  }, [open])

  const wisselKolom = (kolom: Kolom) =>
    zet({
      kolommen: voorkeur.kolommen.includes(kolom)
        ? voorkeur.kolommen.filter((k) => k !== kolom)
        : [...voorkeur.kolommen, kolom],
    })

  return (
    <div className="weergavebalk">
      <div className="modusgroep" role="group" aria-label="Weergave">
        {MODI.map(({ sleutel, naam, Icoon }) => (
          <button
            key={sleutel}
            className={voorkeur.modus === sleutel ? 'aan' : undefined}
            aria-pressed={voorkeur.modus === sleutel}
            title={naam}
            aria-label={naam}
            onClick={() => zet({ modus: sleutel })}
          >
            <Icoon size={15} />
          </button>
        ))}
      </div>

      <div className="menuhouder" ref={menu}>
        <button className="knop klein" onClick={() => setOpen((o) => !o)}>
          <IcoonSchuif size={14} />
          Sorteren en kolommen
        </button>

        {open && (
          <div className="menu">
            <p className="menukop">Sorteren op</p>
            {SORTERINGEN.map(({ sleutel, naam }) => (
              <button
                key={sleutel}
                className={voorkeur.sorteer === sleutel ? 'aan' : undefined}
                onClick={() =>
                  zet(
                    voorkeur.sorteer === sleutel
                      ? { oplopend: !voorkeur.oplopend }
                      : { sorteer: sleutel, oplopend: true },
                  )
                }
              >
                {naam}
                {voorkeur.sorteer === sleutel && (
                  <span className="rek">{voorkeur.oplopend ? 'oplopend' : 'aflopend'}</span>
                )}
              </button>
            ))}

            <p className="menukop">Ordening</p>
            <label className="menuvink">
              <input
                type="checkbox"
                checked={voorkeur.mappenBoven}
                onChange={(e) => zet({ mappenBoven: e.target.checked })}
              />
              Mappen bovenaan
            </label>

            <p className="menukop">Kolommen</p>
            {KOLOMMEN.map(({ sleutel, naam }) => (
              <label key={sleutel} className="menuvink">
                <input
                  type="checkbox"
                  checked={voorkeur.kolommen.includes(sleutel)}
                  onChange={() => wisselKolom(sleutel)}
                />
                {naam}
              </label>
            ))}
            <p className="menuvoet">Sleep een kolomkop om de volgorde te wisselen.</p>
          </div>
        )}
      </div>
    </div>
  )
}
