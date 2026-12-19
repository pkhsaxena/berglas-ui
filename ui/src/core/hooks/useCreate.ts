import { useState } from 'react'
import { api, encodeText, type Secret } from '../api'
import { metaCache, versionsKey } from '../cache'
import { lintEnv } from '../envlint'
import { looksLikeEnv, parseEnv } from '../envfile'
import { kmsKeyFor, protectedFor, useSettings } from '../settings'
import { type Source, sourceId } from '../sources'
import { errText } from './useApp'

const SM_NAME = /^[A-Za-z0-9_-]{1,255}$/

/** Returns why a name is unusable for this backend, or ''. */
export function nameProblem(backend: Source['backend'], name: string): string {
  if (!name) return 'enter a name'
  if (backend === 'sm') return SM_NAME.test(name) ? '' : 'secret manager names are 1-255 of A-Z a-z 0-9 _ -'
  if (/\s/.test(name)) return 'no spaces in names'
  if (name.startsWith('/') || name.includes('//')) return 'no leading or doubled slashes'
  if (name.length > 1024) return 'at most 1024 characters'
  return ''
}

export const KMS_KEY = /^projects\/[^/]+\/locations\/[^/]+\/keyRings\/[^/]+\/cryptoKeys\/[^/]+$/

/**
 * Creates a secret in one source: edit → review → save. The review is the
 * confirmation step; protected names also need the confirm word typed.
 */
/**
 * `initial` prefills the name and value, e.g. from a dropped file. A prefill
 * that is ready to create opens on the review screen; one that isn't (no
 * name yet, no KMS key) opens the form, saying what is missing. With `edit`
 * (a duplicate, whose name and source are still to choose) it always opens
 * the form.
 *
 * `source` may change while the form is open (a duplicate's target): the
 * KMS key follows it, unless one was typed for that source.
 */
export function useCreate(source: Source, onCreated: (s: Secret) => void, initial?: { name: string; text: string; edit?: boolean; kms?: { source: string; key: string } }) {
  const settings = useSettings()
  const problemOf = (n: string, t: string, k: string) =>
    nameProblem(source.backend, n.trim()) ||
    (t === '' ? 'the value is empty' : '') ||
    (source.backend === 'storage' && !KMS_KEY.test(k.trim()) ? 'kms key must look like projects/…/locations/…/keyRings/…/cryptoKeys/…' : '')
  const initialProblem = initial ? problemOf(initial.name, initial.text, kmsKeyFor(settings, source) || (initial.kms?.source === sourceId(source) ? initial.kms.key : '')) : ''
  const [phase, setPhase] = useState<'editing' | 'review' | 'saving'>(initial && !initial.edit && !initialProblem ? 'review' : 'editing')
  const [name, setName] = useState(initial?.name ?? '')
  const [text, setText] = useState(initial?.text ?? '')
  // a typed key belongs to the source it was typed for
  const [typedKms, setTypedKms] = useState<{ source: string; key: string } | null>(null)
  // else the source's configured key, else the original's when a duplicate stays in its bucket
  const kmsKey = typedKms?.source === sourceId(source) ? typedKms.key : kmsKeyFor(settings, source) || (initial?.kms?.source === sourceId(source) ? initial.kms.key : '')
  const setKmsKey = (key: string) => setTypedKms({ source: sourceId(source), key })
  const [error, setError] = useState(initial?.edit ? '' : initialProblem)

  const ref = { backend: source.backend, parent: source.parent, name: name.trim() }
  const isProtected = protectedFor(settings, ref)

  const review = () => {
    const problem = problemOf(name, text, kmsKey)
    setError(problem)
    if (!problem) setPhase('review')
  }

  const save = async (confirm?: string) => {
    setPhase('saving')
    setError('')
    try {
      const s = await api.create(
        { ...ref, plaintext: encodeText(text), kmsKey: source.backend === 'storage' ? kmsKey.trim() : undefined },
        confirm,
      )
      metaCache.delete(versionsKey(ref)) // a re-used name must not show the old history
      onCreated(s)
    } catch (e) {
      setError(errText(e))
      setPhase('review')
    }
  }

  const env = looksLikeEnv(text) ? parseEnv(text) : null

  return {
    phase,
    name,
    setName,
    text,
    setText,
    kmsKey,
    setKmsKey,
    kmsFromConfig: !!kmsKeyFor(settings, source),
    env,
    /** duplicate keys and empty values (shown at review; never block) */
    warnings: phase === 'editing' ? [] : lintEnv(text),
    ref,
    isProtected,
    error,
    review,
    backToEdit: () => setPhase('editing'),
    save,
  }
}
