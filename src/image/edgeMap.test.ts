import { expect, test } from 'vitest'
import { edgeMap, edgeMapSettings, heartReach } from './edgeMap.js'

/** RGBA pixels of a size × size picture, opaque where inside(x, y) is true. */
const picture = (size: number, inside: (x: number, y: number) => boolean): Uint8ClampedArray => {
  const data = new Uint8ClampedArray(size * size * 4)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) data[(y * size + x) * 4 + 3] = inside(x, y) ? 255 : 0
  return data
}
const at = (map: Uint8ClampedArray, size: number, x: number, y: number) => {
  const i = (y * size + x) * 4
  return { depth: map[i]!, share: map[i + 1]!, band: map[i + 2]! }
}

test('the band follows the outline, depth grows inward, and the heart share runs 0 to 1 to the edge', () => {
  // radius 45: the centre is deeper than the jelly band reaches (34px)
  const size = 120
  const disc = picture(size, (x, y) => Math.hypot(x - 60, y - 60) < 45)
  const map = edgeMap(disc, size, size, { x: 0.5, y: 0.5 })
  const edge = at(map, size, 103, 60)
  const centre = at(map, size, 60, 60)
  const outside = at(map, size, 2, 2)
  expect(edge.band).toBeGreaterThan(240)
  expect(centre.band).toBeLessThan(10)
  expect(outside.band).toBe(0)
  expect(centre.depth).toBeGreaterThan(edge.depth)
  expect(outside.depth).toBe(0)
  expect(centre.share).toBeLessThan(5)
  // just inside the edge: about the whole way from the heart to the edge
  expect(edge.share / 255).toBeCloseTo(1 / edgeMapSettings.heartRange, 1)
  expect(outside.share).toBe(255)
})

test('the ripple path of a round body around the heart is round', () => {
  const size = 100
  const inside = new Uint8Array(size * size)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) inside[y * size + x] = Math.hypot(x - 50, y - 50) < 30 ? 1 : 0
  const reach = heartReach(inside, size, size, 50, 50)
  expect(Math.min(...reach)).toBeGreaterThan(27)
  expect(Math.max(...reach)).toBeLessThan(33)
})

test("the picture's own border is not an edge: a body cut off at the bottom does not sway there", () => {
  const size = 100
  const cut = picture(size, (_, y) => y >= 40) // full width, down to the bottom border
  const map = edgeMap(cut, size, size, { x: 0.5, y: 0.7 })
  expect(at(map, size, 50, 41).band).toBeGreaterThan(240) // the real outline at the top
  expect(at(map, size, 50, 99).band).toBe(0) // the bottom row, 60px below that outline
  expect(at(map, size, 0, 90).band).toBe(0) // the left border, 51px below that outline
})
