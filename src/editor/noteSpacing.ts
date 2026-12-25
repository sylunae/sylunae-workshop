import { TextSelection } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'

const boundary = /(?<=\p{Script=Han})(?=[A-Za-z])|(?<=[A-Za-z])(?=\p{Script=Han})/u

// Include only the two adjacent characters so existing mixed text stays untouched.
function spacedInsertion(left: string, text: string, right: string) {
  if (!text) return null
  const before = boundary.test(left + text[0]) ? ' ' : ''
  const after = boundary.test(text.at(-1) + right) ? ' ' : ''
  const value = before + text.replaceAll(new RegExp(boundary, 'gu'), ' ') + after
  return value === text ? null : { value, caret: value.length - after.length }
}

export function spaceTitleInput(input: HTMLInputElement, text: string | null) {
  const end = input.selectionEnd
  if (!text || end === null || end !== input.selectionStart) return
  const start = end - text.length
  if (start < 0 || input.value.slice(start, end) !== text) return
  const insertion = spacedInsertion(input.value.charAt(start - 1), text, input.value.charAt(end))
  if (!insertion) return
  input.setRangeText(insertion.value, start, end, 'end')
  input.setSelectionRange(start + insertion.caret, start + insertion.caret)
}

export function spaceNoteInput(view: EditorView, from: number, to: number, text: string) {
  if (!view.editable || view.composing || !text) return false
  const { doc, storedMarks, tr } = view.state
  const start = doc.resolve(from)
  const end = doc.resolve(to)
  if (!start.sameParent(end) || start.parent.type.spec.code ||
      (storedMarks ?? start.marks()).some(mark => mark.type.spec.code)) return false
  const left = start.nodeBefore?.text?.at(-1) ?? ''
  const right = end.nodeAfter?.text?.charAt(0) ?? ''
  const insertion = spacedInsertion(left, text, right)
  if (!insertion) return false
  tr.insertText(insertion.value, from, to)
  tr.setSelection(TextSelection.create(tr.doc, from + insertion.caret))
  view.dispatch(tr.scrollIntoView())
  return true
}

export function spaceNoteComposition(view: EditorView, text: string) {
  if (!text) return
  // Let ProseMirror finish reconciling the IME's DOM changes first.
  setTimeout(() => {
    if (view.isDestroyed || view.composing) return
    const { $cursor } = view.state.selection as TextSelection
    if (!$cursor || $cursor.parentOffset < text.length) return
    const from = $cursor.pos - text.length
    if (view.state.doc.textBetween(from, $cursor.pos) === text) {
      spaceNoteInput(view, from, $cursor.pos, text)
    }
  }, 0)
}
