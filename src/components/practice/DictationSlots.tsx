import { useMemo, type ChangeEvent, type RefObject } from 'react'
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
  const slotGroups = useMemo(() => buildSlotGroups(targetText), [targetText])

  return (
    <div className="relative flex flex-1 flex-col transition-colors">
      <div className="flex flex-1 overflow-y-auto px-8 py-10">
        <div className="m-auto flex w-full max-w-[620px] flex-wrap content-start items-baseline text-left font-sans text-[clamp(24px,2.1vw,32px)] font-medium leading-[1.8] tracking-normal">
          {slotGroups.map((group, groupIndex) => {
            const typedLength = group.filter((item) => item.index < typedCount).length
            const typedPrefix = group.slice(0, typedLength).map((item) => item.char).join('')
            return (
              <span key={groupIndex} className="inline-flex max-w-full shrink-0 flex-wrap items-baseline">
                {typedPrefix && <span className="max-w-full whitespace-pre-wrap break-words border-b-2 border-transparent pb-[0.14em] leading-[1.25] text-mint">{typedPrefix}</span>}
                {group.slice(typedLength).map((item) => {
                  const current = item.index === typedCount
                  const space = item.char === ' '
                  return (
                    <span
                      key={current ? `${item.index}-${flashCount}` : item.index}
                      className={`relative inline-block whitespace-pre border-b-2 pb-[0.14em] leading-[1.25] ${space ? 'border-transparent' : current ? 'border-white/45' : 'border-white/20'} ${space ? '' : 'text-transparent'} ${current && flash ? 'animate-shake' : ''}`}
                    >
                      {space ? ' ' : item.char}
                      {current && <span className={`absolute -left-[2px] top-0 h-[1.1em] w-[2px] rounded-full ${focused ? 'animate-pulse bg-accent' : 'bg-white/35'}`} />}
                    </span>
                  )
                })}
              </span>
            )
          })}
        </div>
      </div>

      {!completed && hintLevel > 0 && hintToken && (
        <div className="pointer-events-none absolute inset-x-0 bottom-5 flex justify-center">
          <div className="flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/15 bg-white/10 px-3 py-1.5 font-sans text-xs font-medium text-white backdrop-blur"><Lightbulb size={12} /><span>{hintLevel === 1 ? `${hintToken.clean.charAt(0)}…` : hintToken.clean}</span></div>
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
          // 播放快捷键不能被当作文本输入写入
          if (event.ctrlKey && (event.code === 'Space' || event.key === ' ')) event.preventDefault()
        }}
        readOnly={completed}
        aria-label={t('practice.inputLabel')}
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        className="absolute inset-0 z-10 h-full w-full cursor-text resize-none border-0 bg-transparent p-0 text-transparent caret-transparent opacity-0 outline-none"
      />
    </div>
  )
}
