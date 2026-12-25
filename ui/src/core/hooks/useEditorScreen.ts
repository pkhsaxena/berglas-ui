import { useState } from 'react'
import type { Ref } from '../api'
import type { EnvTone } from '../envtone'
import { protectedFor, readOnlyFor, useSettings } from '../settings'
import { editorView, keepsTyped, keyMark, sectionEnd } from '../views/editor'
import type { useEditor } from './useEditor'
import type { Pinned } from './usePinned'

/**
 * The editor screen's state for every skin: the add-key form, the typed
 * confirm and the decisions in views/editor.ts. The skin only renders it.
 */
export function useEditorScreen(base: Ref, ed: ReturnType<typeof useEditor>, pinned: Pinned | null | undefined, tone: EnvTone | null) {
  const settings = useSettings()
  const isProtected = protectedFor(settings, base)
  const readOnly = readOnlyFor(settings, base)

  // reset while rendering when the phase changes, not in an effect, so a stale confirm never shows for a frame
  const [typed, setTyped] = useState('')
  const [phase, setPhase] = useState(ed.phase)
  if (ed.phase !== phase) {
    setPhase(ed.phase)
    if (!keepsTyped(ed.phase)) setTyped('')
  }

  const [newKey, setNewKey] = useState('')
  const [newValue, setNewValue] = useState('')
  const [section, setSection] = useState('') // '' = end of file
  const [addErr, setAddErr] = useState('')
  const add = () => {
    const msg = ed.edits.addKey(newKey, newValue, sectionEnd(ed.draft, section))
    setAddErr(msg)
    if (!msg) {
      setNewKey('')
      setNewValue('')
    }
  }

  const view = editorView({
    phase: ed.phase,
    draft: ed.draft,
    tone,
    isProtected,
    readOnly,
    typed,
    pinned: pinned && { name: pinned.ref.name, text: pinned.value?.text ?? null, env: !!pinned.value?.env },
  })

  return {
    ...view,
    isProtected,
    readOnly,
    envOrder: settings.envOrder,
    markOf: (key: string, value: string) => keyMark(ed, key, value),
    typed: { value: typed, set: setTyped },
    addForm: { key: newKey, setKey: setNewKey, value: newValue, setValue: setNewValue, section, setSection, error: addErr, submit: add },
  }
}
