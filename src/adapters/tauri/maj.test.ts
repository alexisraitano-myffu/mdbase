import { describe, expect, it } from 'vitest'
import { aChercher, annonceVisible, type SuiviVersions } from './maj'

const JOUR = '2026-12-23'
const trouvee: SuiviVersions = { actif: true, chercheLe: JOUR, annonce: { version: '1.19.0', installable: true, depuis: '1.18.0' } }

describe('nouvelles versions', () => {
  it('une recherche par jour, aucune si c’est coupé', () => {
    expect(aChercher({ actif: true }, JOUR)).toBe(true)
    expect(aChercher(trouvee, JOUR)).toBe(false)
    expect(aChercher(trouvee, '2026-12-24')).toBe(true)
    expect(aChercher({ actif: false }, JOUR)).toBe(false)
  })

  it('l’annonce reste d’un lancement à l’autre, et s’efface une fois l’app à jour', () => {
    expect(annonceVisible(trouvee, JOUR, '1.18.0')).toEqual({ version: '1.19.0', installable: true })
    expect(annonceVisible(trouvee, JOUR, '1.19.0')).toBeNull()
    expect(annonceVisible({ actif: true, chercheLe: JOUR }, JOUR, '1.18.0')).toBeNull()
  })

  it('« Plus tard » la repousse au lendemain ; l’interrupteur la coupe', () => {
    expect(annonceVisible({ ...trouvee, repousseeLe: JOUR }, JOUR, '1.18.0')).toBeNull()
    expect(annonceVisible({ ...trouvee, repousseeLe: JOUR }, '2026-12-24', '1.18.0')).not.toBeNull()
    expect(annonceVisible({ ...trouvee, actif: false }, JOUR, '1.18.0')).toBeNull()
  })
})
