const headings = ['north','northeast','east','southeast','south','southwest','west','northwest']
const turns = new Map([
  ['left', 'Turn left'], ['right', 'Turn right'],
  ['slight left', 'Bear left'], ['slight right', 'Bear right'],
  ['sharp left', 'Turn sharply left'], ['sharp right', 'Turn sharply right'],
  ['straight', 'Continue straight'], ['uturn', 'Make a U-turn']
])
const text = value => typeof value === 'string' ? value.trim() : ''

function instruction(step) {
  const { type, modifier, bearing_after: bearing, exit } = step.maneuver
  const road = text(step.name) || text(step.ref)
  const onto = road ? ' onto ' + road : ''
  const on = road ? ' on ' + road : ''
  if (type === 'depart') {
    const start = Number.isFinite(bearing) && bearing >= 0 && bearing <= 360
      ? 'Head ' + headings[Math.round(bearing / 45) % 8] : 'Start'
    return { direction:type, label:start + on }
  }
  if (type === 'arrive') {
    const side = ['left','right'].includes(modifier) ? ' on the ' + modifier : ''
    return { direction:type, label:(side ? 'Destination' + side : 'Arrive at destination') + (road ? ' · ' + road : '') }
  }
  if (type === 'roundabout' || type === 'rotary') {
    const circle = text(step.rotary_name) || (type === 'rotary' ? 'the traffic circle' : 'the roundabout')
    const label = Number.isSafeInteger(exit) && exit > 0
      ? `At ${circle}, take exit ${exit}${onto}` : 'Enter ' + circle + (road && road !== circle ? ' · ' + road : '')
    return { direction:'roundabout', label }
  }
  if (type === 'exit roundabout' || type === 'exit rotary') {
    return { direction:'roundabout', label:(type === 'exit rotary' ? 'Exit the traffic circle' : 'Exit the roundabout') + onto }
  }
  // Non-turn notifications may omit the modifier. The proxy represents an
  // omitted string by ''. A fork or actual turn still needs a direction.
  if((modifier==null||modifier==='')&&['notification','new name','continue'].includes(type))
    return {direction:'straight',label:'Continue'+on}
  if (!text(type) || !turns.has(modifier)) return null
  const direction = modifier.replace('sharp ', '').replace(' ', '-')
  const side = modifier.split(' ').at(-1)
  const turn = turns.get(modifier)
  let label = turn + onto
  if (modifier !== 'uturn') {
    const lateral = side === 'left' || side === 'right'
    switch (type) {
      case 'fork': label = (lateral ? 'Keep ' + side : turn) + ' at the fork' + onto; break
      case 'merge': label = 'Merge' + (lateral ? ' ' + side : '') + onto; break
      case 'on ramp':
      case 'off ramp':
      case 'ramp': label = 'Take the ramp' + (lateral ? ' on the ' + side : '') + onto; break
      case 'new name':
      case 'notification': label = 'Continue' + (lateral ? ', bearing ' + side : '') + on; break
      case 'continue': label = turn + (road ? ' to stay on ' + road : ''); break
      case 'end of road': label = turn + ' at the end of the road' + onto; break
      case 'roundabout turn': label = turn + ' at the roundabout' + onto; break
    }
  }
  return { direction, label }
}

export function routeSteps(route) {
  const result = []
  if (!Array.isArray(route?.legs)) return []
  // Do not show a partial set of directions if a maneuver cannot be interpreted.
  for (const leg of route.legs) {
    if (!Array.isArray(leg?.steps) || !leg.steps.length) return []
    for (const step of leg.steps) {
      if (!Array.isArray(step?.maneuver?.location)) return []
      const [lon,lat] = step.maneuver.location
      const { distance } = step
      if (!Number.isFinite(lon) || Math.abs(lon) > 180 || !Number.isFinite(lat) || Math.abs(lat) > 90 ||
          !Number.isFinite(distance) || distance < 0) return []
      const action = instruction(step)
      if (!action) return []
      result.push({ ...action, distance, lon, lat })
    }
  }
  return result
}
