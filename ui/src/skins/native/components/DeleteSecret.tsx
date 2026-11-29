import { useEffect, useRef } from 'react'
import { type Ref, refString } from '../../../core/api'
import type { useDelete } from '../../../core/hooks/useDelete'
import { CONFIRM_WORD, readOnlyFor, useSettings } from '../../../core/settings'
import { ConfirmName, ErrorText } from './bits'

type Props = { base: Ref; versions: number | null; del: ReturnType<typeof useDelete> }

export function DeleteSecret({ base, versions, del }: Props) {
  // the source can turn read-only while the confirmation is open
  const readOnly = readOnlyFor(useSettings(), base)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (del.open) ref.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [del.open])
  if (!del.open) return null
  return (
    <div ref={ref} className="section danger">
      <h3 className="bad-text">Delete {refString(base)}?</h3>
      <div>
        This deletes the secret and {versions === null ? 'all its versions' : `${versions} version${versions === 1 ? '' : 's'}`}, including history. It can't be undone.
      </div>
      <div className="muted small">Anything that reads this secret (deploys, services) will start failing.</div>
      <ConfirmName name={base.name} word={CONFIRM_WORD} action="deleting" value={del.typed} onChange={del.setTyped} why="Deleting is permanent." />
      <div className="row">
        <button className="btn danger" onClick={del.remove} disabled={readOnly || !del.confirmed || del.busy} title={readOnly ? 'read-only by config: the core refuses writes to this source' : undefined}>
          {del.busy ? 'Deleting…' : 'Delete permanently'}
        </button>
        <button className="btn" onClick={del.cancel} disabled={del.busy}>
          Cancel
        </button>
        <ErrorText>{del.error && `Couldn't delete — ${del.error}`}</ErrorText>
      </div>
    </div>
  )
}
