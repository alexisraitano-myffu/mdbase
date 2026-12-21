import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, expect, test } from '@playwright/test'
import { choisir } from './espace'

// Accueil : essayer l'app sans rien installer, avec la démo copiée dans le
// stockage du navigateur (voir src/adapters/fsa/demo.ts).

test('« Essayer avec la démo » ouvre la démo ; « Repartir d’une démo neuve » efface les changements', async ({ page }) => {
  const erreurs: string[] = []
  page.on('pageerror', (e) => erreurs.push(String(e)))
  await page.goto('./') // relatif à baseURL, qui peut porter un sous-chemin
  await page.getByRole('button', { name: 'Essayer avec la démo' }).click()
  await expect(page.locator('.nom-espace')).toHaveText('Espace de démo')
  await page.locator('.entree-base', { hasText: 'Projets' }).click()
  await expect(page.locator('.rangee', { hasText: 'Site vitrine' })).toBeVisible()

  // Un changement dans la démo, puis retour à l'accueil : la démo est reprise telle quelle.
  await page.getByRole('button', { name: /Nouvelle ligne/ }).click()
  await expect(page.locator('.rangee input:focus')).toBeVisible() // titre de la ligne créée en édition
  await page.keyboard.type('Ligne d’essai')
  await page.keyboard.press('Enter')
  await expect(page.locator('.rangee', { hasText: 'Ligne d’essai' })).toBeVisible()
  await page.evaluate(() => indexedDB.deleteDatabase('mdbase')) // oublie le dossier mémorisé : retour à l'accueil
  await page.reload()
  await page.getByRole('button', { name: 'Reprendre la démo' }).click()
  await page.locator('.entree-base', { hasText: 'Projets' }).click()
  await expect(page.locator('.rangee', { hasText: 'Ligne d’essai' })).toBeVisible()

  // « Changer de dossier » ramène à l'accueil, d'où l'on repart d'une démo neuve.
  await page.getByRole('button', { name: 'Changer de dossier' }).click()
  await page.getByRole('button', { name: 'Repartir d’une démo neuve' }).click()
  await page.locator('.entree-base', { hasText: 'Projets' }).click()
  await expect(page.locator('.rangee', { hasText: 'Site vitrine' })).toBeVisible()
  await expect(page.locator('.rangee', { hasText: 'Ligne d’essai' })).toHaveCount(0)
  expect(erreurs).toEqual([])
})

test('la démo se rouvre au rechargement (mémorisée par une marque, pas par son dossier OPFS)', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('button', { name: 'Essayer avec la démo' }).click()
  await expect(page.locator('.nom-espace')).toHaveText('Espace de démo')
  // Relire un handle OPFS depuis IndexedDB fait planter Chromium en navigation privée : ce rechargement le vérifie.
  await page.goto('./')
  await expect(page.locator('.nom-espace')).toHaveText('Espace de démo')
})

test('dossier mémorisé sans autorisation : l’accueil reste complet, un refus du navigateur est expliqué', async ({}, info) => {
  // Profil persistant : un vrai dossier mémorisé se relit depuis IndexedDB, ce qui plante en navigation privée.
  const profil = await mkdtemp(join(tmpdir(), 'mdbase-profil-'))
  const context = await chromium.launchPersistentContext(profil, { baseURL: info.project.use.baseURL })
  // Dossier choisi = un dossier OPFS ; autorisation simulée, lue dans localStorage : à redemander, puis refusée (demande bloquée) ou accordée.
  await context.addInitScript(() => {
    window.showDirectoryPicker = (async () =>
      (await navigator.storage.getDirectory()).getDirectoryHandle('mon-dossier', { create: true })) as typeof window.showDirectoryPicker
    const proto = FileSystemHandle.prototype as unknown as Record<string, (...a: unknown[]) => Promise<string>>
    const query = proto.queryPermission!
    const request = proto.requestPermission!
    proto.queryPermission = function (...a) {
      return localStorage.getItem('simuler') ? Promise.resolve('prompt') : query.apply(this, a)
    }
    proto.requestPermission = function (...a) {
      const s = localStorage.getItem('simuler')
      return s ? Promise.resolve(s === 'accepter' ? 'granted' : 'denied') : request.apply(this, a)
    }
  })
  try {
    const erreurs: string[] = []
    const page = context.pages()[0] ?? (await context.newPage())
    page.on('pageerror', (e) => erreurs.push(String(e)))
    await page.goto('./')
    await page.getByRole('button', { name: 'Ouvrir un dossier' }).click()
    await expect(page.locator('.nom-espace')).toHaveText('mon-dossier')
    await page.evaluate(() => localStorage.setItem('simuler', 'refuser'))

    await page.goto('./') // nouvelle visite
    await expect(page.getByRole('button', { name: 'Essayer avec la démo' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Ouvrir un autre dossier' })).toBeVisible()
    await page.getByRole('button', { name: 'Rouvrir « mon-dossier »' }).click()
    await expect(page.locator('.erreur')).toContainText("Le navigateur n'a pas donné l'accès à « mon-dossier »")

    await page.evaluate(() => localStorage.setItem('simuler', 'accepter'))
    await page.getByRole('button', { name: 'Rouvrir « mon-dossier »' }).click()
    await expect(page.locator('.nom-espace')).toHaveText('mon-dossier')
    expect(erreurs).toEqual([])
  } finally {
    await context.close()
    await rm(profil, { recursive: true, force: true })
  }
})

test('barre latérale : la réduire, la redéployer par un bouton ou Ctrl+B, et la retrouver réduite au rechargement', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('button', { name: 'Essayer avec la démo' }).click()
  const barre = page.locator('.barre-laterale')
  await expect(barre).toBeVisible()
  await page.getByRole('button', { name: /Réduire la barre latérale/ }).click()
  await expect(barre).toHaveCount(0)
  await page.waitForTimeout(300)
  await page.screenshot({ path: 'test-results/barre-reduite.png' })
  await page.reload() // préférence de la machine : toujours réduite
  await expect(page.getByRole('button', { name: /Déployer la barre latérale/ })).toBeVisible()
  await expect(barre).toHaveCount(0)
  await page.getByRole('button', { name: /Déployer la barre latérale/ }).click()
  await expect(barre).toBeVisible()
  await page.keyboard.press('ControlOrMeta+b')
  await expect(barre).toHaveCount(0)
  await page.keyboard.press('ControlOrMeta+b')
  await expect(barre).toBeVisible()
  await page.screenshot({ path: 'test-results/barre-deployee.png' })
})

test('thème : suit le système par défaut, se fixe en clair ou en sombre, gardé sur la machine et posé dès l’ouverture', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('button', { name: 'Essayer avec la démo' }).click()
  const html = page.locator('html')
  const fond = () => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)
  await expect(html).toHaveAttribute('data-theme', 'clair')
  const fondClair = await fond()

  // Le système passe en sombre : l'app suit, sans recharger.
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(html).toHaveAttribute('data-theme', 'sombre')
  expect(await fond()).not.toBe(fondClair)

  // Fixé, il ne suit plus le système.
  await page.getByRole('button', { name: 'Affichage' }).click()
  const panneau = page.getByRole('dialog', { name: 'Affichage' })
  await choisir(panneau.getByRole('button', { name: 'Thème' }), 'Clair')
  await expect(html).toHaveAttribute('data-theme', 'clair')
  await choisir(panneau.getByRole('button', { name: 'Thème' }), 'Sombre')
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(html).toHaveAttribute('data-theme', 'sombre')
  await page.keyboard.press('Escape')

  // Gardé sur la machine, et posé dès l'ouverture suivante (l'accueil compris).
  await page.reload()
  await expect(html).toHaveAttribute('data-theme', 'sombre')
  expect(JSON.parse((await page.evaluate(() => localStorage.getItem('mdbase.affichage')))!)).toMatchObject({ theme: 'sombre' })
})

test('pendant la lecture du dossier, une esquisse de l’espace et son nom, pas un écran blanc', async ({ page }) => {
  // Lecture retenue tant que le test ne la libère pas : un gros dossier, sans le générer.
  await page.addInitScript(() => {
    const lire = FileSystemFileHandle.prototype.getFile
    FileSystemFileHandle.prototype.getFile = async function () {
      const w = window as unknown as { retenir?: boolean }
      while (w.retenir) await new Promise((r) => setTimeout(r, 20))
      return lire.call(this)
    }
  })
  await page.goto('./')
  await page.evaluate(() => ((window as unknown as { retenir?: boolean }).retenir = true))
  await page.getByRole('button', { name: 'Essayer avec la démo' }).click()
  const esquisse = page.getByRole('status').filter({ hasText: /Lecture de « .+ »…/ })
  await expect(esquisse).toBeVisible()
  await expect(esquisse).toHaveAttribute('aria-busy', 'true')
  await page.evaluate(() => ((window as unknown as { retenir?: boolean }).retenir = false))
  await expect(page.locator('.nom-espace')).toHaveText('Espace de démo')
  await expect(esquisse).toHaveCount(0)
})

for (const [plateforme, touche] of [['MacIntel', '⌘'], ['Win32', 'Ctrl+']] as const) {
  test(`raccourcis affichés avec ${touche} sur ${plateforme}`, async ({ page }) => {
    await page.addInitScript((p) => Object.defineProperty(navigator, 'platform', { get: () => p }), plateforme)
    await page.goto('./')
    await page.getByRole('button', { name: 'Essayer avec la démo' }).click()
    await expect(page.getByRole('button', { name: `Réduire la barre latérale (${touche}B)` })).toBeVisible()
    await expect(page.getByRole('button', { name: `Passer en consultation (${touche}E)` })).toBeVisible()
    await expect(page.locator('.bouton-recherche kbd').first()).toHaveText(`${touche}K`)
  })
}

test('pas de correction automatique dans les champs d’une ligne, gardée pour le corps des pages', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('button', { name: 'Essayer avec la démo' }).click()
  await page.getByRole('button', { name: /^Rechercher/ }).click()
  const recherche = page.getByPlaceholder('Chercher dans tout l’espace…')
  await expect(recherche).toBeFocused()
  await expect(recherche).toHaveAttribute('autocorrect', 'off')
  await expect(recherche).toHaveJSProperty('spellcheck', false)
  await page.keyboard.press('Escape')

  // Une case du tableau, en édition.
  await page.locator('.entree-base', { hasText: 'Projets' }).click()
  await page.locator('.rangee', { hasText: 'Site vitrine' }).getByText('Site vitrine').dblclick()
  const caseTitre = page.locator('.rangee input:focus')
  await expect(caseTitre).toHaveAttribute('autocorrect', 'off')
  await page.keyboard.press('Escape')

  // Le corps d'une page n'est pas un champ d'une ligne : rien n'y est posé.
  await expect(page.locator('textarea[autocorrect="off"], [contenteditable][autocorrect="off"]')).toHaveCount(0)
})
