import { join } from 'node:path'

/** The utility and its shared chunks are explicitly unpacked for node-mode fork. */
export function mateEvidenceUtilityPath(
  packaged: boolean,
  resources: string,
  mainDirectory: string
): string {
  return packaged
    ? join(resources, 'app.asar.unpacked', 'out', 'main', 'mate-evidence-utility.js')
    : join(mainDirectory, 'mate-evidence-utility.js')
}
