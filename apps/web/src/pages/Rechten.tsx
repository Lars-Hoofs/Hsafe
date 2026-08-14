import { useEffect, useState } from 'react'
import { PERMISSION_LEVELS, type PermissionLevel } from '@kluis/shared'
import { api, ApiError, type Directory, type Permission } from '../api.js'

export function Rechten({ nodeId }: { nodeId: string }) {
  const [rechten, setRechten] = useState<Permission[]>([])
  const [adresboek, setAdresboek] = useState<Directory>({ users: [], groups: [] })
  const [subject, setSubject] = useState('')
  const [level, setLevel] = useState<PermissionLevel>('viewer')
  const [error, setError] = useState<string | null>(null)

  const laden = () =>
    api
      .get<{ permissions: Permission[] }>(`/api/nodes/${nodeId}/permissions`)
      .then((antwoord) => setRechten(antwoord.permissions))

  useEffect(() => {
    void laden().catch(() => setRechten([]))
    void api.get<Directory>('/api/directory').then(setAdresboek)
  }, [nodeId])

  async function ken() {
    if (!subject) return
    const [subjectType, subjectId] = subject.split(':') as ['user' | 'group', string]
    setError(null)
    try {
      await api.put(`/api/nodes/${nodeId}/permissions`, { subjectType, subjectId, level })
      await laden()
    } catch (probleem) {
      setError(probleem instanceof ApiError ? probleem.message : 'Toekennen mislukt')
    }
  }

  async function neemTerug(id: string) {
    setError(null)
    try {
      await api.del(`/api/nodes/${nodeId}/permissions/${id}`)
      await laden()
    } catch (probleem) {
      setError(probleem instanceof ApiError ? probleem.message : 'Intrekken mislukt')
    }
  }

  return (
    <>
      {error && <p className="fout">{error}</p>}

      <div className="veldrij">
        <label className="veld">
          <span>Gebruiker of groep</span>
          <select value={subject} onChange={(e) => setSubject(e.target.value)}>
            <option value="">Kies iemand</option>
            <optgroup label="Gebruikers">
              {adresboek.users.map((u) => (
                <option key={u.id} value={`user:${u.id}`}>
                  {u.displayName}
                </option>
              ))}
            </optgroup>
            <optgroup label="Groepen">
              {adresboek.groups.map((g) => (
                <option key={g.id} value={`group:${g.id}`}>
                  {g.name}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
        <label className="veld">
          <span>Recht</span>
          <select value={level} onChange={(e) => setLevel(e.target.value as PermissionLevel)}>
            {PERMISSION_LEVELS.map((niveau) => (
              <option key={niveau} value={niveau}>
                {niveau}
              </option>
            ))}
          </select>
        </label>
        <button className="knop" onClick={() => void ken()}>
          Toekennen
        </button>
      </div>

      <p className="uitleg">
        Een recht hier geldt ook voor alles in deze map. Zet je op een submap iets anders, dan
        vervangt dat het geerfde recht voor die tak.
      </p>

      <table>
        <thead>
          <tr>
            <th>Wie</th>
            <th>Recht</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rechten.map((recht) => (
            <tr key={recht.id}>
              <td>
                {recht.name} <span className="grijs">({recht.subjectType})</span>
              </td>
              <td>{recht.level}</td>
              <td className="tools">
                <button className="tekstknop" onClick={() => void neemTerug(recht.id)}>
                  Intrekken
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {rechten.length === 0 && <p className="leeg">Hier staat nog niets; alles wordt geerfd.</p>}
    </>
  )
}
