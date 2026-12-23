// Écrit latest.json, lu par l'app de bureau pour trouver et vérifier la dernière
// version (spec §17) : node .github/derniere-version.mjs <version> <adresse des fichiers> <mac.sig> <windows.sig>
import { readFileSync, writeFileSync } from 'node:fs'

const [version, adresse, mac, windows] = process.argv.slice(2)
const cle = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8')).plugins.updater.pubkey
if (!cle) throw new Error('Clé publique absente de src-tauri/tauri.conf.json (plugins.updater.pubkey)')

/** Identifiant de la clé (minisign) : 8 octets après les 2 de l'algorithme, dans une clé publique comme dans une signature. */
const identifiant = (fichier) => Buffer.from(Buffer.from(fichier, 'base64').toString('utf8').split('\n')[1], 'base64').subarray(2, 10).toString('hex')

// Une signature faite avec une autre clé que celle des apps installées serait refusée par toutes.
const signature = (chemin) => {
  const s = readFileSync(chemin, 'utf8').trim()
  if (identifiant(s) !== identifiant(cle)) throw new Error(`${chemin} : signé avec une autre clé que celle de l'app`)
  return s
}
const surMac = { signature: signature(mac), url: `${adresse}/mdbase-mac.app.tar.gz` }
const platforms = {
  'darwin-aarch64': surMac,
  'darwin-x86_64': surMac,
  'windows-x86_64': { signature: signature(windows), url: `${adresse}/mdbase-windows-installeur.exe` },
}
writeFileSync('latest.json', JSON.stringify({ version, pub_date: new Date().toISOString(), platforms }, null, 2))
