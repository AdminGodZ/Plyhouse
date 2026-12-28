import { app } from 'electron'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { bundledEngines, REGICIDE_NAME } from './bundled-engines'
import { regicideBuild, systemName } from './system-name'
import type { AboutInfo } from '../shared/types'

const read = (file: string): string => {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

export function aboutInfo(regicidePath: string): AboutInfo {
  const build = regicideBuild(read(join(dirname(regicidePath), 'build-info.json')))
  return {
    version: app.getVersion(),
    system: systemName(process.platform, process.getSystemVersion(), {
      appleSilicon: process.arch === 'arm64' || app.runningUnderARM64Translation,
      osRelease: process.platform === 'linux' ? read('/etc/os-release') : ''
    }),
    // The Full and the Lite build are the same Stockfish.
    chessEngine: bundledEngines[0].name.replace(/ Full$/, ''),
    checkersEngine: build ? `${REGICIDE_NAME} (build ${build})` : REGICIDE_NAME,
    sandboxOff: app.commandLine.hasSwitch('no-sandbox')
  }
}
