export function createTabRowReorder(units, rows, render, focusHandle) {
  let source;
  let target;

  function setTarget(row) {
    if (target === row) return;
    target?.classList.remove('compose-tab-drop-target');
    target = row;
    target?.classList.add('compose-tab-drop-target');
  }

  function finishDrag() {
    source?.row.classList.remove('compose-tab-dragging');
    source = undefined;
    setTarget();
  }

  return (row, handle, index) => {
    handle.draggable = units.length > 1;
    handle.disabled = units.length < 2;
    handle.addEventListener('dragstart', event => {
      if (handle.disabled) return;
      finishDrag();
      source = { row, index };
      row.classList.add('compose-tab-dragging');
      const { left, top } = row.getBoundingClientRect();
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('application/x-deepnight-tab-row', String(index));
      event.dataTransfer.setDragImage(row, event.clientX - left, event.clientY - top);
    });
    handle.addEventListener('dragend', finishDrag);

    row.addEventListener('dragover', event => {
      if (!source) return;
      event.preventDefault();
      const canMove = source.index !== index;
      event.dataTransfer.dropEffect = canMove ? 'move' : 'none';
      setTarget(canMove ? row : undefined);
    });
    row.addEventListener('dragleave', event => {
      if (target === row && !row.contains(event.relatedTarget)) setTarget();
    });
    row.addEventListener('drop', event => {
      if (!source) return;
      event.preventDefault();
      const from = source.index;
      finishDrag();
      if (from === index || from < 0 || from >= units.length || index < 0 || index >= units.length) return;

      const reduceMotion = rows.ownerDocument.defaultView.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const oldTops = reduceMotion ? null : new Map(units.map((unit, position) => [
        unit, rows.children[position].getBoundingClientRect().top
      ]));
      const [unit] = units.splice(from, 1);
      units.splice(index, 0, unit);
      render();
      focusHandle(index);
      if (oldTops) {
        Array.from(rows.children).forEach((item, position) => {
          const offset = oldTops.get(units[position]) - item.getBoundingClientRect().top;
          if (offset) {
            item.animate([{ transform: `translateY(${offset}px)` }, { transform: 'none' }], {
              duration: 180, easing: 'ease-out'
            });
          }
        });
      }
    });
  };
}
