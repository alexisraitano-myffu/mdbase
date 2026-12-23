import { expect, test, type Page } from '@playwright/test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

// Nouvelles versions de l'app de bureau (spec §17). Le natif est simulé : les
// commandes de src-tauri répondent depuis une copie de la démo en mémoire. La
// vraie installation se vérifie sur un build signé, pas ici.

const DEMO = fileURLToPath(new URL('../exemples/espace-demo/', import.meta.url))
const demo = () => {
  const f: Record<string, string> = {}
  const parcourir = (d: string) => {
    for (const n of readdirSync(d)) {
      const c = join(d, n)
      if (statSync(c).isDirectory()) parcourir(c)
      else f[relative(DEMO, c).replaceAll('\\', '/')] = readFileSync(c, 'utf8')
    }
  }
  parcourir(DEMO)
  return f
}

type Natif = { appels: string[]; fichiers: Record<string, string>; echec?: string; reseau: boolean; finir(): void; progres(n: number): void }
type Reponse = { version: string; installable: boolean } | null

function simulerNatif(p: { fichiers: Record<string, string>; reponse: Reponse; reseau: boolean }) {
  const rappels = new Map<number, (e: unknown) => void>()
  const ecoutes = new Map<string, number>()
  let suivant = 1
  let telecharge = () => {}
  const natif: Natif = {
    appels: [],
    fichiers: p.fichiers,
    reseau: p.reseau,
    finir: () => telecharge(),
    progres: (n) => rappels.get(ecoutes.get('maj-progres') ?? 0)?.({ event: 'maj-progres', id: 0, payload: n }),
  }
  const lire = (c: string) => {
    if (!(c in natif.fichiers)) throw 'introuvable'
    return natif.fichiers[c]
  }
  const commandes: Record<string, (a: Record<string, string>) => unknown> = {
    dossier_memorise: () => '/essai/espace',
    lister: ({ dossier }) => {
      const debut = dossier ? `${dossier}/` : ''
      const noms = new Map<string, string>()
      for (const c of Object.keys(natif.fichiers))
        if (c.startsWith(debut)) {
          const [nom, ...reste] = c.slice(debut.length).split('/')
          noms.set(nom!, reste.length ? 'dossier' : 'fichier')
        }
      return [...noms].map(([nom, type]) => ({ nom, type }))
    },
    lire: ({ chemin }) => lire(chemin!),
    date_modification: ({ chemin }) => (lire(chemin!), 1),
    ecrire: ({ chemin, contenu }) => void (natif.fichiers[chemin!] = contenu!),
    'plugin:app|version': () => '1.18.0',
    'plugin:event|listen': (a) => (ecoutes.set(a.event!, Number(a.handler)), Number(a.handler)),
    'plugin:event|unlisten': () => null,
    maj_chercher: () => {
      if (!natif.reseau) throw 'error sending request'
      return p.reponse
    },
    maj_telecharger: () => new Promise<void>((ok) => (telecharge = ok)),
    maj_installer: () => {
      if (natif.echec) throw natif.echec
      return new Promise(() => {})
    },
  }
  Object.assign(window, {
    natif,
    __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
    __TAURI_INTERNALS__: {
      transformCallback: (f: (e: unknown) => void) => (rappels.set(suivant, f), suivant++),
      unregisterCallback: () => {},
      invoke: async (commande: string, args: Record<string, string> = {}) => {
        natif.appels.push(commande)
        return commandes[commande]?.(args) ?? null
      },
    },
  })
}

const agir = <T>(page: Page, f: (n: Natif) => T) => page.evaluate(`(${f.toString()})(window.natif)`) as Promise<T>
const appels = async (page: Page, nom: string) => (await agir(page, (n) => n.appels)).filter((a) => a === nom).length

async function ouvrir(page: Page, reponse: Reponse, reseau = true) {
  await page.addInitScript(simulerNatif, { fichiers: demo(), reponse, reseau })
  await page.goto('./')
  await expect(page.locator('.entree-base').first()).toBeVisible()
}
const annonce = (page: Page) => page.locator('.annonce-version')
const NOUVELLE = { version: '1.19.0', installable: true }

test('annonce une version, la télécharge sans bloquer, puis l’installe', async ({ page }) => {
  await ouvrir(page, NOUVELLE)
  await expect(annonce(page)).toContainText('mdbase 1.19.0 est disponible')
  await annonce(page).getByRole('button', { name: 'Mettre à jour' }).click()
  await agir(page, (n) => n.progres(42))
  await expect(annonce(page)).toContainText('Téléchargement : 42 %')
  await expect(annonce(page).getByRole('button')).toHaveCount(0)
  expect(await appels(page, 'maj_installer')).toBe(0)
  await agir(page, (n) => n.finir())
  await expect(annonce(page)).toContainText('va redémarrer')
  await expect.poll(() => appels(page, 'maj_installer')).toBe(1)
})

test('« Plus tard » la cache pour la journée, sans nouvelle recherche au lancement suivant', async ({ page }) => {
  await ouvrir(page, NOUVELLE)
  await annonce(page).getByRole('button', { name: 'Plus tard' }).click()
  await expect(annonce(page)).toHaveCount(0)
  await page.reload()
  await expect(page.locator('.entree-base').first()).toBeVisible()
  await expect(annonce(page)).toHaveCount(0)
  expect(await appels(page, 'maj_chercher')).toBe(0)
})

test('un échec se dit, avec le téléchargement à la main', async ({ page }) => {
  await ouvrir(page, NOUVELLE)
  await agir(page, (n) => void (n.echec = 'signature refusée'))
  await annonce(page).getByRole('button', { name: 'Mettre à jour' }).click()
  await agir(page, (n) => n.finir())
  await expect(annonce(page)).toContainText('Mise à jour impossible, rien n’a changé (signature refusée)')
  await expect(annonce(page).getByRole('button', { name: 'Télécharger' })).toBeVisible()
  await expect(annonce(page).getByRole('button', { name: 'Réessayer' })).toBeVisible()
})

test('la version portable renvoie au téléchargement', async ({ page }) => {
  await ouvrir(page, { version: '1.19.0', installable: false })
  await expect(annonce(page)).toContainText('se remplace à la main')
  await expect(annonce(page).getByRole('button', { name: 'Mettre à jour' })).toHaveCount(0)
  await annonce(page).getByRole('button', { name: 'Télécharger' }).click()
  await expect.poll(() => appels(page, 'plugin:opener|open_url')).toBe(1)
})

test('hors ligne : rien au lancement, la recherche à la main le dit ; l’interrupteur coupe tout', async ({ page }) => {
  await ouvrir(page, NOUVELLE, false)
  await expect.poll(() => appels(page, 'maj_chercher')).toBe(1)
  await expect(annonce(page)).toHaveCount(0)
  await page.getByRole('button', { name: 'Affichage' }).click()
  const panneau = page.getByRole('dialog', { name: 'Affichage' })
  await expect(panneau).toContainText('mdbase 1.18.0')
  await panneau.getByRole('button', { name: 'Vérifier maintenant' }).click()
  await expect(panneau).toContainText('GitHub ne répond pas')
  await agir(page, (n) => void (n.reseau = true))
  await panneau.getByRole('button', { name: 'Vérifier maintenant' }).click()
  await expect(panneau).toContainText('La version 1.19.0 est disponible')
  await expect(annonce(page)).toBeVisible()
  await panneau.getByRole('switch', { name: 'Annoncer les nouvelles versions' }).click()
  await expect(annonce(page)).toHaveCount(0)
  await page.reload()
  await expect(page.locator('.entree-base').first()).toBeVisible()
  expect(await appels(page, 'maj_chercher')).toBe(0)
})
