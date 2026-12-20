import assert from 'node:assert/strict'
import test from 'node:test'
import {analyzeItinerary as analyze} from '../itinerary.mjs'

const jp = {country: 'JP', start: '2027-01-01', end: '2027-01-07', gb: 9}
const tw = {country: 'TW', start: '2027-01-08', end: '2027-01-08', gb: 1}
const data = {countries: ['JP'], start: jp.start, end: jp.end, gb: jp.gb}
const trip = {legs: [jp, tw], previous: [jp], owned: [data]}
const day = n => new Date(Date.UTC(2027, 0, n)).toISOString().slice(0, 10)
const mb = n => Math.round(1000 * n)

test('Taiwan added to a covered Japan trip', () => {
  const snapshot = structuredClone(trip), result = analyze(trip)
  assert.deepEqual(result.changes, {addedCountries: ['TW'], removedCountries: [],
    changed: true, shifted: false, extendedDays: 1, gbDelta: 1,
    previousDays: 7, previousGB: 9, currentDays: 8, currentGB: 10})
  assert.deepEqual(result.gaps, [{...tw, reason: 'country', peakGB: 1}])
  assert.equal(result.unusedGB, 0)
  assert.deepEqual(trip, snapshot)
})
test('same duration moved by one day, then shortened or changed in volume only', () => {
  const later = {...jp, start: day(2), end: day(8)}
  const move = analyze({...trip, legs: [later]})
  assert.equal(move.changes.changed, true)
  assert.equal(move.changes.shifted, true)
  assert.equal(move.changes.extendedDays, 0)
  assert.deepEqual(move.gaps, [{country: 'JP', start: day(8), end: day(8), gb: 1.285, peakGB: 1.285, reason: 'validity'}])
  const shorter = analyze({...trip, legs: [jp], previous: trip.legs})
  assert.deepEqual(shorter.changes.removedCountries, ['TW'])
  assert.equal(shorter.changes.gbDelta, -1)
  assert.equal(shorter.changes.extendedDays, 0)
  const redistributed = analyze({...trip, previous: trip.legs, legs: [{...jp, gb: 8}, {...tw, gb: 2}]})
  assert.equal(redistributed.changes.changed, true)
  assert.equal(redistributed.changes.gbDelta, 0)
  assert.equal(redistributed.changes.shifted, false)
})
test('inclusive UTC leap days and calendar-year transitions', () => {
  for (const [start, end] of [['2028-02-28','2028-03-01'],['2026-12-30','2027-01-01'],['2027-03-13','2027-03-15']]) {
    const leg = {...jp, start, end, gb: 10}
    const r = analyze({legs: [leg], owned: []})
    assert.deepEqual(r.gaps, [{...leg, peakGB: 3.334, reason: 'no_plan'}])
    assert.equal(r.changes.currentDays, 3)
    assert.equal(r.changes.changed, false)
    assert.equal(r.changes.previousDays, null)
  }
})
test('validity inside a stop yields two separate residual intervals', () => {
  const input = {legs: [{...jp, gb: 7}], owned: [{...data, start: day(3), end: day(5)}]}
  const r = analyze(input)
  assert.deepEqual(r.gaps, [1,6].map(i => ({country: 'JP', start: day(i), end: day(i+1), gb: 2, peakGB: 1, reason: 'validity'})))
  assert.equal(r.unusedGB, 6)
  const partial = analyze({...input, owned: [{...input.owned[0], gb: 1.3}]})
  assert.deepEqual(partial.gaps[1], {country: 'JP', start: day(4), end: day(7), gb: 3.7, peakGB: 1, reason: 'mixed'})
})
test('one shared balance is never reapplied at each border', () => {
  const shared = {...data, countries: ['JP','TW'], end: tw.end}
  const r = analyze({...trip, owned: [{...shared, gb: 9.999}]})
  assert.deepEqual(r.gaps, [{...tw, gb: 0.001, peakGB: 0.001, reason: 'balance'}])
  assert.deepEqual(r.allocation, [{country:'JP',usedGB:9,missingGB:0},{country:'TW',usedGB:0.999,missingGB:0.001}])
  assert.deepEqual(analyze({...trip, owned: [{...shared, gb: 10}]}).gaps, [])
  const skip = analyze({...trip, owned: [{...shared, countries: ['TW']}]})
  assert.equal(skip.unusedGB, 8)
  assert.deepEqual(skip.gaps, [{...jp, reason:'country', peakGB:1.286}])
})
test('date, volume and input structure validation', () => {
  const bad = [null, undefined, 17, false, [], {}, {...trip, passenger: 'x'}, {...trip, legs: []},
    {...trip, owned: null}, {...trip, owned: [data, data]}, {...trip, owned: Array(1)},
    {...trip, previous: null}, {...trip, previous: []}, {...trip, previous: [tw, jp]},
    {...trip, legs: [jp, {...tw, country: 'JP'}]}, {...trip, legs: [jp, {...tw,start:day(7)}]},
    {...trip, legs: [jp,{...tw, start:day(9), end:day(9)}]}, {...trip, legs:[{...jp,gb:1100},tw]},
    {...trip, legs: [{...jp,end:'2028-01-01'}]}]
  for (const x of [{start:'2027-02-29'}, {start:'2100-02-29'}, {start:'1999-12-31'}, {start:day(9)},
    {country: 'jp'}, {country:['JP']}, {gb: 0.099}, {gb: 1.00001}, {gb: NaN}, {gb: 1100.1},
    {gb:'2'}, {end: '2027-01-07T00:00Z'}, {end: '2027-1-7'}, {id: 1}]) bad.push({...trip, legs:[{...jp,...x}]})
  for (const x of [{countries: []}, {countries:['JP','JP']}, {countries:['JP',false]}, {countries:'JP'},
    {gb: Infinity}, {gb: -1}, {gb:100000.001}, {start:day(8)}, {end:'2027-02-30'}, {secret:'x'}])
    bad.push({...trip, owned:[{...data,...x}]})
  for (const x of bad) assert.throws(() => analyze(x), TypeError)
  const max = analyze({legs:[{...jp, gb: 1100,end:'2027-12-31'}],owned:[{...data, start:'2000-01-01',end:'2100-12-31',gb:100000}]})
  assert.equal(max.unusedGB, 98900)
  assert.equal(max.changes.currentDays, 365)
})
test('deterministic balance, quantity and calendar invariants across 1,000 itineraries', () => {
  let seed = 7
  const draw = n => (seed = (1664525 * seed + 1013904223) >>> 0) % n
  for (let i=0; i<1000; i++) {
    let cursor = 1
    const legs = ['JP','TW','KR'].slice(0,1 + draw(3)).map(country => {
      const start = day(cursor)
      cursor += 1 + draw(120)
      return {country, start, end: day(cursor-1), gb:i % 3 ? (100 + draw(15000))/1000 : 0.1}
    })
    const lo = 1+draw(cursor), hi = lo+draw(cursor)
    const o = {countries: ['JP','TW','KR'].slice(draw(3)), start:day(lo), end:day(hi), gb:draw(35000)/1000}
    const r = analyze({legs, owned:[o], previous: legs})
    assert.equal(r.changes.changed, false)
    assert.ok(r.gaps.length<=6)
    assert.equal(r.changes.currentDays, cursor-1)
    let used = 0
    for (const [index, l] of legs.entries()) {
      const gaps = r.gaps.filter(g => g.country === l.country)
      const alloc = r.allocation[index]
      assert.equal(mb(l.gb), mb(alloc.usedGB)+mb(alloc.missingGB))
      assert.equal(gaps.reduce((a,g)=>a+mb(g.gb),0),mb(alloc.missingGB))
      if (!o.countries.includes(l.country)) assert.equal(alloc.usedGB,0)
      for (const [k,g] of gaps.entries()) {
        assert.ok(g.start>=l.start && g.start<=g.end && g.end<=l.end && (!k || gaps[k-1].end<g.start))
        assert.ok(g.peakGB>0 && g.peakGB<=g.gb && g.peakGB<=r.needs[index].peakGB)
      }
      used += mb(alloc.usedGB)
    }
    assert.equal(used+mb(r.unusedGB),mb(o.gb))
  }
})

test('sparse MB across a long trip retain both boundary dates', () => {
  const leg = {...jp, gb: 0.1, end: day(365)}
  const noPlan = analyze({legs: [leg], owned: []})
  assert.deepEqual(noPlan.gaps, [{...leg, peakGB: 0.001, reason: 'no_plan'}])
  const mid = analyze({legs: [leg], owned: [{...data, start: day(2), end: day(364)}]})
  assert.deepEqual(mid.gaps, [1,365].map(d => ({
    country: 'JP', start: day(d), end: day(d), gb: 0.001, peakGB: 0.001, reason: 'validity'
  })))
  assert.equal(mid.allocation[0].usedGB, 0.098)
})
