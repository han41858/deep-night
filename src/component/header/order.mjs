function isVisibleHeaderItem(item, combined) {
  return item !== 'greeting' && item !== 'transitional' && !(combined && item === 'clock');
}

export function visibleHeaderOrder(order, combined = false) {
  return order.filter(item => isVisibleHeaderItem(item, combined));
}

export function moveVisibleHeaderItem(order, origin, destination, combined = false) {
  const visible = visibleHeaderOrder(order, combined);
  if (!Number.isInteger(origin) || !Number.isInteger(destination) ||
      origin < 0 || destination < 0 || origin >= visible.length || destination >= visible.length ||
      origin === destination) {
    return order;
  }

  const [moved] = visible.splice(origin, 1);
  visible.splice(destination, 0, moved);
  let index = 0;
  return order.map(item => isVisibleHeaderItem(item, combined) ? visible[index++] : item);
}
