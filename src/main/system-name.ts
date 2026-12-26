/** The system as people know it, such as "Windows 11 (build 26100)". */
export function systemName(
  platform: NodeJS.Platform,
  version: string,
  { appleSilicon = false, osRelease = '' }: { appleSilicon?: boolean; osRelease?: string } = {}
): string {
  if (platform === 'darwin') return `macOS ${version} (${appleSilicon ? 'Apple silicon' : 'Intel'})`
  if (platform === 'win32') {
    // Windows 11 still calls itself 10.0. Only the build number tells them apart.
    const build = Number(version.split('.')[2])
    return build ? `Windows ${build >= 22000 ? 11 : 10} (build ${build})` : 'Windows'
  }
  return /^PRETTY_NAME="?([^"\n]+)/m.exec(osRelease)?.[1] ?? 'Linux'
}

/** The commit Regicide was built from, shortened, out of its build-info.json. */
export function regicideBuild(info: string): string | null {
  return /"source":\s*"[^"]*@([0-9a-f]{7})[0-9a-f]*"/.exec(info)?.[1] ?? null
}
