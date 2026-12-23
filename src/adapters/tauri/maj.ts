import { getVersion } from '@tauri-apps/api/app'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'

// Nouvelles versions de l'app de bureau (spec §17) : le natif demande à GitHub
// la dernière version et l'installe (src-tauri/src/maj.rs). Ici, ce que la
// machine retient : l'interrupteur, le jour de la dernière recherche, l'annonce.

export const PAGE_VERSIONS = 'https://github.com/alexisraitano-myffu/mdbase/releases/latest'

/** `installable` : faux pour la version portable, qui se remplace à la main. */
export type Annonce = { version: string; installable: boolean }

export type SuiviVersions = {
  /** Chercher les nouvelles versions (oui par défaut). */
  actif: boolean
  /** Jour de la dernière recherche réussie : une par jour au plus. */
  chercheLe?: string
  /** Ce qu'elle a trouvé, et la version de l'app à ce moment-là : après une mise à jour, l'annonce ne vaut plus. */
  annonce?: Annonce & { depuis: string }
  /** Jour où l'annonce a été repoussée : elle revient le lendemain. */
  repousseeLe?: string
}

const CLE = 'mdbase.versions'

export function lireSuivi(): SuiviVersions {
  try {
    const brut = JSON.parse(localStorage.getItem(CLE) ?? 'null') as Partial<SuiviVersions> | null
    return { ...brut, actif: brut?.actif !== false }
  } catch {
    return { actif: true }
  }
}

export function garderSuivi(s: SuiviVersions): void {
  try {
    localStorage.setItem(CLE, JSON.stringify(s))
  } catch {
    // stockage indisponible : la recherche se refera au prochain lancement
  }
}

export const aChercher = (s: SuiviVersions, jour: string): boolean => s.actif && s.chercheLe !== jour

/** L'annonce à montrer, ou `null` : coupée, repoussée aujourd'hui, ou déjà installée. */
export function annonceVisible(s: SuiviVersions, jour: string, version: string): Annonce | null {
  if (!s.actif || !s.annonce || s.annonce.depuis !== version || s.repousseeLe === jour) return null
  return { version: s.annonce.version, installable: s.annonce.installable }
}

export const versionInstallee = (): Promise<string> => getVersion()

export const chercherVersion = (): Promise<Annonce | null> => invoke('maj_chercher')

/**
 * Télécharge la dernière version, puis l'installe et relance l'app : ne revient
 * qu'en cas d'échec. `avant` écrit ce qui est en attente, une fois le paquet
 * prêt : on a pu continuer à travailler pendant le téléchargement.
 */
export async function installerVersion(progres: (pourcent: number) => void, avant: () => Promise<void>): Promise<void> {
  const arret = await listen<number>('maj-progres', (e) => progres(e.payload))
  try {
    await invoke('maj_telecharger')
    await avant()
    await invoke('maj_installer')
  } finally {
    arret()
  }
}
