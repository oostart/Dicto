export interface WordToken {
  original: string
  clean: string
}

const contractions: Record<string, string> = {
  "aren't": 'are not', "can't": 'can not', "couldn't": 'could not', "didn't": 'did not',
  "doesn't": 'does not', "don't": 'do not', "hadn't": 'had not', "hasn't": 'has not',
  "haven't": 'have not', "he'd": 'he would', "he'll": 'he will', "he's": 'he is',
  "i'd": 'i would', "i'll": 'i will', "i'm": 'i am', "i've": 'i have',
  "isn't": 'is not', "it's": 'it is', "let's": 'let us', "she'd": 'she would',
  "she'll": 'she will', "she's": 'she is', "that's": 'that is', "there's": 'there is',
  "they'd": 'they would', "they'll": 'they will', "they're": 'they are', "they've": 'they have',
  "wasn't": 'was not', "we'd": 'we would', "we'll": 'we will', "we're": 'we are',
  "we've": 'we have', "weren't": 'were not', "what's": 'what is', "won't": 'will not',
  "wouldn't": 'would not', "you'd": 'you would', "you'll": 'you will', "you're": 'you are',
  "you've": 'you have',
}

export function stripPunctuation(word: string) {
  return word.trim().replace(/[’‘]/g, "'").replace(/^[^\w']+|[^\w']+$/g, '')
}

export function tokenize(text: string): WordToken[] {
  return text.trim().split(/\s+/).map((original) => ({ original, clean: stripPunctuation(original) })).filter((token) => token.clean)
}

export function normalizeWord(word: string, strictCase = false) {
  const clean = stripPunctuation(word)
  return strictCase ? clean : clean.toLowerCase()
}

export function acceptedSpellings(target: string, strictCase = false): string[] {
  const normalized = normalizeWord(target, strictCase)
  const expanded = contractions[strictCase ? normalized : normalized.toLowerCase()]
  return expanded ? [normalized, strictCase ? preserveCase(expanded, normalized) : expanded] : [normalized]
}

export function wordsEquivalent(input: string, target: string, strictCase = false) {
  const normalizedInput = canonicalPhrase(input, strictCase)
  const normalizedTarget = canonicalPhrase(target, strictCase)
  return normalizedInput === normalizedTarget
}

export function canonicalPhrase(value: string, strictCase = false) {
  return value.trim().split(/\s+/).map((word) => {
    const normalized = normalizeWord(word, strictCase)
    const expanded = contractions[strictCase ? normalized : normalized.toLowerCase()]
    return expanded ? (strictCase ? preserveCase(expanded, normalized) : expanded) : normalized
  }).join(' ')
}

export function isWordPrefix(input: string, target: string, strictCase = false) {
  const normalizedInput = normalizeWord(input, strictCase)
  if (!normalizedInput) return true
  return acceptedSpellings(target, strictCase).some((spelling) => spelling.startsWith(normalizedInput))
}

function preserveCase(expanded: string, source: string) {
  if (!source) return expanded
  return source[0] === source[0].toUpperCase()
    ? expanded.charAt(0).toUpperCase() + expanded.slice(1)
    : expanded
}
