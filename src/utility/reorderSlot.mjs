const midpointMargin = 4;

export function canMoveToReorderSlot(midpoints, current, destination, pointerY) {
  if (current < 0 || destination < 0 || destination > midpoints.length || current === destination) return false;

  // Crossing the same original midpoint in the opposite direction requires
  // moving the pointer past its other side, even if Sortable swapped the rows.
  if (destination > current) return pointerY >= midpoints[destination - 1] + midpointMargin;
  return pointerY <= midpoints[destination] - midpointMargin;
}

export function getReorderSlot(midpoints, current, centerY) {
  let candidate = current;
  while (canMoveToReorderSlot(midpoints, current, candidate + 1, centerY)) candidate++;
  if (candidate === current) {
    while (canMoveToReorderSlot(midpoints, current, candidate - 1, centerY)) candidate--;
  }
  return candidate;
}
