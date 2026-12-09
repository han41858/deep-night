export function createTabRowReorder(units, render, focusHandle) {
  let draggedIndex;

  return (row, handle, index) => {
    handle.draggable = units.length > 1;
    handle.disabled = units.length < 2;
    handle.addEventListener('dragstart', event => {
      if (handle.disabled) return;
      draggedIndex = index;
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('application/x-deepnight-tab-row', String(index));
    });
    // The source may be detached when the editor renders the new order.
    handle.addEventListener('dragend', () => { draggedIndex = undefined; });

    row.addEventListener('dragover', event => {
      if (draggedIndex === undefined) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
    });
    row.addEventListener('drop', event => {
      if (draggedIndex === undefined) return;
      event.preventDefault();
      const from = draggedIndex;
      draggedIndex = undefined;
      if (from === index || from < 0 || from >= units.length || index < 0 || index >= units.length) return;

      const [unit] = units.splice(from, 1);
      units.splice(index, 0, unit);
      render();
      focusHandle(index);
    });
  };
}
