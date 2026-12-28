import { readFileSync } from 'node:fs'
import { test as base } from '@playwright/test'

const { headers } = JSON.parse(readFileSync('../vercel.json', 'utf8')).headers[0] as {
  headers: { key: string; value: string }[]
}
const live = Object.fromEntries(headers.map(({ key, value }) => [key.toLowerCase(), value]))

/**
 * Opens the page with the headers that Vercel sends. The policy names each inline script by its
 * hash. When one changes, a test fails with its new hash, which belongs in vercel.json.
 */
export const test = base.extend({
  page: async ({ page }, run) => {
    const blocked: string[] = []
    page.on('console', (message) => {
      if (message.text().includes('Content Security Policy')) blocked.push(message.text())
    })
    await page.route('/', async (route) => {
      const response = await route.fetch()
      await route.fulfill({ response, headers: { ...response.headers(), ...live } })
    })
    await run(page)
    base.expect(blocked).toEqual([])
  }
})
