// Duplicate a secret: its current value, read now, becomes the start of a
// new secret in any writable source. Nothing is written here; the create
// form's review and Create do that, as for any new secret.
import { refString, type Ref } from './api'
import { readValue } from './hooks/useSecret'
import { readOnlyFor, type Settings } from './settings'
import { sourceId, type Source } from './sources'

export type DuplicateDraft = {
  name: string
  text: string
  from: string
  duplicate: true
  /** a storage original's KMS key, offered when the copy stays in its bucket */
  kms?: { source: string; key: string }
}

/** Reads the secret's latest version for a duplicate. Throws for a value that isn't text, which the form can't hold. */
export async function duplicateDraft(ref: Ref): Promise<DuplicateDraft> {
  const latest = { backend: ref.backend, parent: ref.parent, name: ref.name }
  const { secret, value } = await readValue(latest)
  if (value.text === null) throw new Error(`${ref.name} isn't text (${value.size} bytes), so it can't be duplicated here`)
  const kms = ref.backend === 'storage' && secret.kmsKey ? { source: sourceId(ref), key: secret.kmsKey } : undefined
  return { name: `${ref.name}-copy`, text: value.text, from: refString(latest), duplicate: true, ...(kms && { kms }) }
}

/** The sources a duplicate can go to: those that accept writes. */
export const duplicateTargets = (sources: Source[], settings: Settings) => sources.filter((s) => !readOnlyFor(settings, s))
