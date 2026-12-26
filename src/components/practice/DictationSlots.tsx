import { useLayoutEffect, useMemo, useRef, type ChangeEvent, type RefObject } from 'react'
import { Lightbulb } from 'lucide-react'
import { useT } from '../../i18n/useT'
import type { WordToken } from '../../utils/textMatcher'

interface Slot {
  char: string
  index: number
}

// 尾随空格归属前一个单词，既保留词间距，也避免空格单独换行
function buildSlotGroups(text: string): Slot[][] {
  const groups: Slot[][] = []
  let word: Slot[] = []
  text.split('').forEach((char, index) => {
    word.push({ char, index })
    if (char === ' ') {
      groups.push(word)
      word = []
    }
  })
  if (word.length) groups.push(word)
  return groups
}

interface Props {
  targetText: string
  typedValue: string
  typedCount: number
  completed: boolean
  flash: boolean
  flashCount: number
  focused: boolean
  hintLevel: number
  hintToken?: WordToken
  inputRef: RefObject<HTMLTextAreaElement>
  onFocus: () => void
  onBlur: () => void
  onChange: (event: ChangeEvent<HTMLTextAreaElement>) => void
}

// 默写字符位：已输入 / 当前光标 / 待输入三种状态，附提示气泡与隐形输入框
export default function DictationSlots({
  targetText,
  typedValue,
  typedCount,
  completed,
  flash,
  flashCount,
  focused,
  hintLevel,
  hintToken,
  inputRef,
  onFocus,
  onBlur,
  onChange,
}: Props) {
  const t = useT()
  const caretRef = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    caretRef.current?.scrollIntoView({ block: 'nearest' })
  }, [targetText, typedCount])
  const slotGroups = useMemo(() => buildSlotGroups(targetText), [targetText])

  return (
    <div className="relative flex min-h-0 flex-1 cursor-text flex-col" onClick={() => inputRef.current?.focus()}>
      <div className="flex min-h-0 flex-1 overflow-y-auto scroll-py-8 px-6 py-10">
        <div className="slots">
          {slotGroups.map((group, groupIndex) => {
            const typedLength = group.filter((item) => item.index < typedCount).length
            const typedPrefix = group.slice(0, typedLength).map((item) => item.char).join('')
            return (
              <span key={groupIndex} className="inline-flex max-w-full shrink-0 flex-wrap items-baseline">
                {typedPrefix && <span className="max-w-full whitespace-pre-wrap break-words border-b-2 border-transparent pb-[0.14em] leading-[1.25] text-ink">{typedPrefix}</span>}
                {group.slice(typedLength).map((item) => {
                  const current = item.index === typedCount
                  const space = item.char === ' '
                  return (
                    <span
                      ref={current ? caretRef : null}
                      key={current ? `${item.index}-${flashCount}` : item.index}
                      className={`relative inline-block whitespace-pre border-b-2 pb-[0.14em] leading-[1.25] ${space ? 'border-transparent' : current ? 'border-accent' : 'border-[var(--bar)]'} ${space ? '' : 'text-transparent'} ${current && flash ? 'animate-shake' : ''}`}
                    >
                      {space ? ' ' : item.char}
                      {current && <span className={`absolute -left-[2px] top-0 h-[1.1em] w-[2px] rounded-full ${focused ? 'animate-pulse bg-mint' : 'bg-muted'}`} />}
                    </span>
                  )
                })}
              </span>
            )
          })}
        </div>
      </div>

      {!completed && hintLevel > 0 && hintToken && (
        <div className="pointer-events-none absolute inset-x-0 bottom-2 flex justify-center">
          <div className="flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-soft px-3 py-1.5 font-sans text-base font-semibold text-accent"><Lightbulb size={12} /><span>{hintLevel === 1 ? `${hintToken.clean.charAt(0)}…` : hintToken.clean}</span></div>
        </div>
      )}

      <textarea
        ref={inputRef}
        value={completed ? targetText : typedValue}
        onChange={onChange}
        onFocus={onFocus}
        onBlur={onBlur}
        onSelect={(event) => {
          const element = event.currentTarget
          const end = element.value.length
          if (element.selectionStart !== end || element.selectionEnd !== end) element.setSelectionRange(end, end)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.preventDefault()
        }}
        readOnly={completed}
        aria-label={t('practice.inputLabel')}
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        className="pointer-events-none absolute bottom-0 left-1/2 h-px w-px resize-none border-0 bg-transparent p-0 text-transparent caret-transparent opacity-0 outline-none"
      />
    </div>
  )
}
