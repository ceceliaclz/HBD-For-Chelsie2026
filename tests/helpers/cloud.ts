import { createClient } from '@supabase/supabase-js'
// @ts-expect-error plain JS helper shared with the end-to-end scripts
import { createMockCloud, sharedBookSeed } from '../../scripts/mock-cloud.mjs'

export interface MockCloud {
  db: {
    couple_books: Array<Record<string, unknown>>
    members: Array<Record<string, unknown>>
    places: Array<Record<string, unknown>>
    place_photos: Array<Record<string, unknown>>
  }
  config: { down: boolean; statusColumn: boolean; strictStatus: boolean; privateApi: boolean; locked: boolean }
  files: Map<string, Uint8Array>
  log: string[]
  seed(seed: unknown): void
  listen(): Promise<number>
  close(): Promise<void>
}

export async function startCloud(): Promise<{ cloud: MockCloud; client: ReturnType<typeof createClient> }> {
  const cloud = createMockCloud() as MockCloud
  const port = await cloud.listen()
  const client = createClient(`http://127.0.0.1:${port}`, 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  return { cloud, client }
}

export { sharedBookSeed }
