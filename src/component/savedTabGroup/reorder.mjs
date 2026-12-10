import { canMoveToReorderSlot } from '../../utility/reorderSlot.mjs';

const rowAnimations = new WeakMap();

function stopRowAnimation(row) {
  rowAnimations.get(row)?.cancel();
  rowAnimations.delete(row);
}

function animateRow(row, offset) {
  if (Math.abs(offset) < 1) return;
  rowAnimations.set(row, row.animate([
    { transform: `translateY(${offset}px)` },
    { transform: 'none' }
  ], { duration: 180, easing: 'ease-out' }));
}

function prefersReducedMotion(rows) {
  return rows.ownerDocument.defaultView.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function createTabRowDragPreview(rows) {
  let items;
  let midpoints;
  let destination;
  let centerOffset;

  return (phase, from, event) => {
    if (phase === 'start') {
      rows.classList.add('compose-tab-rows-dragging');
      items = Array.from(rows.children);
      // Layout offsets ignore animation transforms. Keep the original slot boundaries
      // for the whole drag, even after the rows visually change places.
      midpoints = items.filter((_, index) => index !== from)
        .map(row => row.offsetTop + row.offsetHeight / 2);
      const source = items[from];
      centerOffset = source.getBoundingClientRect().top + source.offsetHeight / 2 - event.clientY;
      destination = from;
      return;
    }

    if (phase === 'end') {
      rows.classList.remove('compose-tab-rows-dragging');
      if (destination !== from) {
        items.forEach(row => {
          stopRowAnimation(row);
          row.style.order = '';
        });
      }
      items = undefined;
      midpoints = undefined;
      destination = undefined;
      return;
    }

    const centerY = event.clientY + centerOffset - rows.getBoundingClientRect().top;
    const candidate = midpoints.filter(midpoint => centerY >= midpoint).length;
    const to = canMoveToReorderSlot(midpoints, destination, candidate, centerY)
      ? candidate : destination;
    if (phase === 'drop' || to === destination) return to;

    const oldTops = prefersReducedMotion(rows) ? null
      : new Map(items.map(row => [row, row.getBoundingClientRect().top]));
    const ordered = items.slice();
    const [dragged] = ordered.splice(from, 1);
    ordered.splice(to, 0, dragged);
    ordered.forEach((row, index) => {
      stopRowAnimation(row);
      // CSS order keeps the native drag source attached and leaves the draft untouched.
      row.style.order = to === from ? '' : String(index);
    });
    destination = to;
    if (oldTops) {
      items.forEach(row => animateRow(row, oldTops.get(row) - row.getBoundingClientRect().top));
    }
    return to;
  };
}

export function createTabRowReorder(units, rows, render, focusHandle, previewDrag) {
  let source;
  let target;

  function setTarget(row) {
    if (target === row) return;
    target?.classList.remove('compose-tab-drop-target');
    target = row;
    target?.classList.add('compose-tab-drop-target');
  }

  function finishDrag(restoreFocus = false) {
    const focusedHandle = source?.focusedHandle;
    if (source) {
      previewDrag?.('end', source.index);
      source.row.classList.remove('compose-tab-dragging');
    }
    source = undefined;
    setTarget();
    if (restoreFocus && focusedHandle?.isConnected) focusedHandle.focus({ preventScroll: true });
  }

  function dragOver(event, row, index) {
    if (!source) return;
    event.preventDefault();
    const to = previewDrag ? previewDrag('over', source.index, event) : index;
    const canMove = source.index !== to;
    event.dataTransfer.dropEffect = canMove ? 'move' : 'none';
    setTarget(previewDrag ? source.row : (canMove ? row : undefined));
  }

  function drop(event, index) {
    if (!source) return;
    event.preventDefault();
    const from = source.index;
    const to = previewDrag ? previewDrag('drop', from, event) : index;
    if (from === to || from < 0 || from >= units.length || to < 0 || to >= units.length) {
      finishDrag(true);
      return;
    }

    const oldTops = prefersReducedMotion(rows) ? null : new Map(units.map((unit, position) => [
      unit, rows.children[position].getBoundingClientRect().top
    ]));
    finishDrag();
    const [unit] = units.splice(from, 1);
    units.splice(to, 0, unit);
    render();
    focusHandle(to);
    if (oldTops) {
      Array.from(rows.children).forEach((item, position) => {
        animateRow(item, oldTops.get(units[position]) - item.getBoundingClientRect().top);
      });
    }
  }

  if (previewDrag) {
    // The gaps between fieldsets are valid drop positions too. Row handlers
    // already process events that bubble from a fieldset.
    rows.addEventListener('dragover', event => {
      if (event.target === rows) dragOver(event);
    });
    rows.addEventListener('drop', event => {
      if (event.target === rows) drop(event);
    });
  }

  return (row, handle, index) => {
    handle.draggable = units.length > 1;
    handle.disabled = units.length < 2;
    handle.addEventListener('dragstart', event => {
      if (handle.disabled) return;
      finishDrag();
      source = {
        row,
        index,
        focusedHandle: handle.ownerDocument?.activeElement === handle ? handle : undefined
      };
      row.classList.add('compose-tab-dragging');
      const { left, top } = row.getBoundingClientRect();
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('application/x-deepnight-tab-row', String(index));
      event.dataTransfer.setDragImage(row, event.clientX - left, event.clientY - top);
      previewDrag?.('start', index, event);
    });
    handle.addEventListener('dragend', () => finishDrag(true));

    row.addEventListener('dragover', event => dragOver(event, row, index));
    row.addEventListener('dragleave', event => {
      if (!previewDrag && target === row && !row.contains(event.relatedTarget)) setTarget();
    });
    row.addEventListener('drop', event => drop(event, index));
  };
}
