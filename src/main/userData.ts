import { app } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

/** Must run before the app is ready. */
export function setUserData(): void {
  if (process.env.MG_USERDATA) {
    app.setPath('userData', process.env.MG_USERDATA)
    return
  }
  // Installs from before the rename keep their notes in the old folder.
  const legacy = join(app.getPath('appData'), 'mojagranola')
  app.setPath('userData', existsSync(legacy) ? legacy : join(app.getPath('appData'), 'prezensonotes'))
}
