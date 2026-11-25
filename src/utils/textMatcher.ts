export interface WordToken {
  original: string
  clean: string
}

export function stripPunctuation(word: string) {
  return word.trim().replace(/[’‘]/g, "'").replace(/^[^\w']+|[^\w']+$/g, '')
}

export function tokenize(text: string): WordToken[] {
  return text.trim().split(/\s+/).map((original) => ({ original, clean: stripPunctuation(original) })).filter((token) => token.clean)
}

// 统一弯引号、破折号与省略号，逐字符比对前先归一化
export function normalizeChars(value: string) {
  return value.replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/[—–]/g, '-')
}
