// Calendar days are inclusive. No carrier, traveller or reservation IDs are needed.
const DAY = 86400000
const iso = day => new Date(day * DAY).toISOString().slice(0, 10)
const mb = gb => Math.round(gb * 1000)
const countryCode = value => typeof value === 'string' && /^[A-Z]{2}$/.test(value)
function requireValid(condition) {
  if (!condition) throw new TypeError('Invalid itinerary or data coverage')
}
function fields(value, required, optional = []) {
  requireValid(value && typeof value === 'object' && !Array.isArray(value) &&
    required.every(key => Object.hasOwn(value, key)) &&
    Object.keys(value).every(key => required.includes(key) || optional.includes(key)))
}
function list(value, min, max) {
  requireValid(Array.isArray(value) && value.length >= min && value.length <= max &&
    Object.keys(value).length === value.length)
  for (let i = 0; i < value.length; i++) requireValid(Object.hasOwn(value, i))
}
function calendarDay(value) {
  requireValid(typeof value === 'string' && /^(20\d{2}|2100)-\d\d-\d\d$/.test(value))
  const day = Date.parse(value + 'T00:00:00Z') / DAY
  requireValid(Number.isInteger(day) && iso(day) === value)
  return day
}
function interval(value, min, max) {
  const first = calendarDay(value.start), last = calendarDay(value.end)
  requireValid(last >= first && Number.isFinite(value.gb) && value.gb >= min &&
    value.gb <= max && mb(value.gb) / 1000 === value.gb)
  return {first, last, total: mb(value.gb)}
}
function route(legs) {
  list(legs, 1, 3)
  const stops = new Map()
  let days = 0, total = 0, next
  for (const leg of legs) {
    fields(leg, ['country', 'start', 'end', 'gb'])
    requireValid(countryCode(leg.country) && !stops.has(leg.country))
    const stop = interval(leg, 0.1, 1100)
    requireValid(next === undefined || next === stop.first)
    next = stop.last + 1
    days += next - stop.first
    total += stop.total
    stops.set(leg.country, stop)
  }
  requireValid(days <= 365 && total <= 1100000)
  return {stops, days, total}
}
function coverage(owned) {
  list(owned, 0, 1)
  if (!owned.length) return null
  const plan = owned[0]
  fields(plan, ['countries', 'start', 'end', 'gb'])
  list(plan.countries, 1, 20)
  const countries = new Set(plan.countries)
  requireValid(countries.size === plan.countries.length && plan.countries.every(countryCode))
  return {...interval(plan, 0, 100000), countries}
}
function compare(current, previous) {
  const before = previous || current
  const addedCountries = [...current.stops.keys()].filter(c => !before.stops.has(c))
  const removedCountries = [...before.stops.keys()].filter(c => !current.stops.has(c))
  let shifted = current.stops.values().next().value.first !== before.stops.values().next().value.first
  let changed = Boolean(addedCountries.length || removedCountries.length)
  for (const [country, stop] of current.stops) {
    const prior = before.stops.get(country)
    if (!prior) continue
    if (prior.first !== stop.first) shifted = true
    if (prior.first !== stop.first || prior.last !== stop.last || prior.total !== stop.total) changed = true
  }
  return {addedCountries, removedCountries, changed, shifted,
    extendedDays: Math.max(0, current.days - before.days),
    gbDelta: (current.total - before.total) / 1000,
    currentDays: current.days, currentGB: current.total / 1000,
    previousDays: previous ? previous.days : null, previousGB: previous ? previous.total / 1000 : null}
}

export function analyzeItinerary(input) {
  fields(input, ['legs', 'owned'], ['previous'])
  const current = route(input.legs)
  const changes = compare(current, input.previous === undefined ? null : route(input.previous))
  const plan = coverage(input.owned)
  let remaining = plan?.total ?? 0
  const needs = [], gaps = [], allocation = []
  for (const [country, {first, last, total}] of current.stops) {
    const days = last - first + 1, base = Math.floor(total / days), extra = total % days
    needs.push({country, start: iso(first), end: iso(last), gb: total / 1000,
      peakGB: Math.ceil(total / days) / 1000})
    let used = 0, gap
    for (let day = first; day <= last; day++) {
      // Assign surplus MB to earlier days. Below 1 MB/day, space whole MB
      // through both endpoints so even a brief expiry is accounted for.
      const offset = day - first
      const demand = base ? base + Number(offset < extra) : offset === 0 ? 1 :
        Math.floor(offset * (total - 1) / (days - 1)) - Math.floor((offset - 1) * (total - 1) / (days - 1))
      const reason = !plan ? 'no_plan' : !plan.countries.has(country) ? 'country'
        : day < plan.first || day > plan.last ? 'validity' : 'balance'
      const taken = reason === 'balance' ? Math.min(demand, remaining) : 0
      remaining -= taken
      used += taken
      const missing = demand - taken
      // A rounding-only zero does not split an uncovered date interval.
      if (taken && !missing || !demand && reason === 'balance' && remaining) {
        gap = undefined
        continue
      }
      if (!gap) {
        gap = {country, start: iso(day), total: 0, peak: 0, reason}
        gaps.push(gap)
      }
      gap.end = iso(day)
      gap.total += missing
      gap.peak = Math.max(gap.peak, missing)
      if (gap.reason !== reason) gap.reason = 'mixed'
    }
    allocation.push({country, usedGB: used / 1000, missingGB: (total - used) / 1000})
  }
  return {changes, needs, allocation, unusedGB: remaining / 1000,
    gaps: gaps.map(({total, peak, ...gap}) => ({...gap, gb: total / 1000, peakGB: peak / 1000}))}
}
