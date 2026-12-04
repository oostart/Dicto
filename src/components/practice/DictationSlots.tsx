import { useMemo, type ChangeEvent, type RefObject } from 'react'
import { Lightbulb } from 'lucide-react'
import { useT } from '../../i18n/useT'
import type { WordToken } from '../../utils/textMatcher'

interface Slot {
  char: string
  index: number
}

// 把句子拆成"单词组 + 空格格"，便于换行时只在词与词之间折行
function buildSlotGroups(text: string): Slot[][] {
  const groups: Slot[][] = []
  let word: Slot[] = []
  text.split('').forEach((char, index) => {
    if (char === ' ') {
      if (word.length) {
        groups.push(word)
        word = []
      }
      groups.push([{ char, index }])
      return
    }
    word.push({ char, index })
  })
  if (word.length) groups.push(word)
  return groups
}

const slot = { height: 'h-14', font: 'text-[28px]', char: 'w-[20px]', space: 'w-[10px]', caret: 'h-9 w-[3px]', dash: 'w-[12px]', spaceDash: 'w-[7px]', area: 'gap-y-4 px-14 py-12', idleDash: 'bg-white/25', caretIdle: 'bg-white/35' }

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
      <div className={`flex flex-1 flex-wrap content-center items-center justify-center ${slot.area}`}>
        {slotGroups.map((group, groupIndex) => (
          <span key={groupIndex} className="inline-flex items-center">
            {group.map((item, slotIndex) => {
              const width = item.char === ' ' ? slot.space : slot.char
              if (item.index < typedCount) {
                return <span key={slotIndex} className={`inline-flex ${slot.height} ${width} items-center justify-center font-sans tracking-[-0.03em] ${slot.font} font-semibold text-mint`}>{item.char}</span>
              }
              if (item.index === typedCount) {
                return (
                  <span key={`${slotIndex}-${flashCount}`} className={`inline-flex ${slot.height} ${width} items-center justify-center ${flash ? 'animate-shake' : ''}`}>
                    <span className={`${slot.caret} rounded-full ${focused ? 'animate-pulse bg-accent' : slot.caretIdle}`} />
                  </span>
                )
              }
              return <span key={slotIndex} className={`inline-flex ${slot.height} ${width} items-center justify-center`}><span className={`block h-[2px] ${item.char === ' ' ? slot.spaceDash : slot.dash} rounded-full ${slot.idleDash}`} /></span>
            })}
          </span>
        ))}
      </div>

      {!completed && hintLevel > 0 && hintToken && (
        <div className="pointer-events-none absolute inset-x-0 bottom-5 flex justify-center">
          <div className="flex items-center gap-1 whitespace-nowrap rounded-lg border border-white/15 bg-white/10 px-3 py-1.5 text-[10px] text-white backdrop-blur"><Lightbulb size={11} /><span className="font-mono">{hintLevel === 1 ? `${hintToken.clean.charAt(0)}…` : hintToken.clean}</span></div>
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
