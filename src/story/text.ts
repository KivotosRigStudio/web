import type { Step } from './model'

export type Option = { id: number; type: string; text: string; ordinal: number }
export type Glyph = { char: string; at: number; color?: string; ruby?: string; italic?: boolean; bold?: boolean }
export type Message = { plain: string; glyphs: Glyph[]; duration: number }

export function splitMessage(step: Step) {
  const choices = step.commands.filter(c => c[1] === 'choice')
  if (!choices.length) {
    const control = step.commands.some(c => ['video','videons2','timelinens'].includes(c[1]))
    return { text: control && /^#(?:video|timelinens)/i.test(step.jp) ? '' : step.jp, options: [] as Option[] }
  }
  const marks = [...step.jp.matchAll(/\[(?:as|ns|s)\d*\]/gi)]
  if (marks.length !== choices.length) throw Error('选项与正文数量不符 · ' + step.id)
  // Japanese markers may use a different s/ns prefix. IDs belong to the command stream.
  const options = choices.map(([ordinal,,, type, id], i) => ({
    ordinal, type: type!, id: Number(id || 0),
    text: step.jp.slice(marks[i].index! + marks[i][0].length, marks[i+1]?.index).trim(),
  }))
  return { text: step.jp.slice(0, marks[0].index).trim(), options }
}

export function message(raw: string, player: string, instant = false): Message {
  const glyphs: Glyph[] = []
  const colors: string[] = []
  let ruby: string | undefined
  let italic = false, bold = false, duration = 0
  const value = raw.replaceAll('#n','\n')
  const control = /\[(?:wa:\d+|ruby=[^\]]*|\/ruby|username|[a-f\d]{6}(?:[a-f\d]{2})?|-|\/?[ib]|\/?log(?:=[^\]]*)?)\]/gi
  function emit(text: string) {
    for (const char of text) {
      if (!instant) duration += char === '\n' ? .2 : .04
      glyphs.push({ char, at: duration, color: colors.at(-1), ruby, italic, bold })
    }
  }
  let prev = 0
  for (const m of value.matchAll(control)) {
    emit(value.slice(prev, m.index))
    prev = m.index! + m[0].length
    const key = m[0].slice(1,-1)
    const tag = key.toLowerCase()
    if (tag === 'username') emit(player || '[USERNAME]')
    else if (tag.startsWith('wa:')) duration += Number(tag.slice(3)) / 1000
    else if (tag.startsWith('ruby=')) ruby = key.slice(5)
    else if (tag === '/ruby') ruby = undefined
    else if (tag === 'i' || tag === '/i') italic = tag === 'i'
    else if (tag === 'b' || tag === '/b') bold = tag === 'b'
    else if (tag === '-') colors.pop()
    else if (/^[0-9a-f]{6,8}$/.test(tag)) colors.push('#' + key)
  }
  emit(value.slice(prev))
  return { glyphs, duration, plain: glyphs.map(g => g.char).join('') }
}
