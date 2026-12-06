import { describe, expect, it } from 'vitest'
import { AVATAR_VARIANTS, avatarVariant, initialsOf } from './avatarColor'

describe('avatar colours', () => {
  it('depend on the permanent id and namespace only, and spread across the palette', () => {
    // Same record, same colour: whatever its name, row or page.
    expect(avatarVariant('contact', 583)).toBe(avatarVariant('contact', 583))
    const used = new Set(Array.from({ length: 200 }, (_, i) => avatarVariant('contact', i + 1)))
    expect(used.size).toBe(AVATAR_VARIANTS) // 200 customers use every tint
    for (const v of used) expect(v).toBeGreaterThanOrEqual(0)
  })

  it('keeps customers and colleagues with the same id apart', () => {
    const differ = Array.from({ length: 50 }, (_, i) => avatarVariant('contact', i + 1) !== avatarVariant('user', i + 1))
    expect(differ.filter(Boolean).length).toBeGreaterThan(30)
  })

  it('makes initials from the first and last word, by character', () => {
    expect(initialsOf('Noa Cohen')).toBe('NC')
    expect(initialsOf('  Noa   Bat   Cohen ')).toBe('NC')
    expect(initialsOf('Madonna')).toBe('M')
    expect(initialsOf('שירה אברהם')).toBe('שא')
    expect(initialsOf('élodie durand')).toBe('ÉD')
    expect(initialsOf('😀 Smile')).toBe('😀S') // not half of a surrogate pair
    expect(initialsOf('   ')).toBe('?')
  })
})
