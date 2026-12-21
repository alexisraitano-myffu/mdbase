/** Sur Mac, la touche des raccourcis est ⌘ (Cmd), ailleurs Ctrl. */
export const MAC = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)

/** Un raccourci tel qu'il s'affiche : « ⌘B » sur Mac, « Ctrl+B » ailleurs. */
export function raccourci(touche: string): string {
  return MAC ? `⌘${touche}` : `Ctrl+${touche}`
}

/**
 * Champ où le clavier appartient à la saisie (Ctrl+Z, Suppr, copier, coller y
 * gardent leur sens natif). Une case à cocher n'en est pas un.
 */
export function estChampDeSaisie(t: EventTarget | null): boolean {
  return (
    t instanceof HTMLElement &&
    (t.isContentEditable || ['TEXTAREA', 'SELECT'].includes(t.tagName) || (t instanceof HTMLInputElement && !['checkbox', 'radio', 'button'].includes(t.type)))
  )
}

/**
 * Pas de correction automatique dans les champs d'une ligne (recherche, cellule,
 * nom de colonne…) : sur Mac, WebKit corrigerait un nom ou un code en silence
 * (« Globex » en « Globe ») et ses bulles couvriraient les résultats. Les textes
 * longs (corps de page, zones de texte) la gardent. Un champ qui fixe lui-même
 * `autocorrect` ou `spellcheck` est laissé tel quel. Rend de quoi se désinscrire.
 */
export function sansCorrectionAutomatique(racine: Document): () => void {
  const regler = (e: FocusEvent) => {
    const champ = e.target
    if (!(champ instanceof HTMLInputElement)) return
    if (!champ.hasAttribute('autocorrect')) champ.setAttribute('autocorrect', 'off')
    if (!champ.hasAttribute('spellcheck')) champ.spellcheck = false
  }
  racine.addEventListener('focusin', regler, true)
  return () => racine.removeEventListener('focusin', regler, true)
}
