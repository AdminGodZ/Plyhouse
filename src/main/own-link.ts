const OWN = ['https://github.com/AdminGodZ/Plyhouse', 'https://plyhouse.admingod.ch']

/** Plyhouse links to its own pages only. Everything else stays closed. */
export function isOwnLink(url: string): boolean {
  return OWN.some((own) => url === own || url.startsWith(`${own}/`))
}
