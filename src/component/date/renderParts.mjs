export function renderParts(container, parts) {
  const children = container.childNodes;
  if (children.length !== parts.length || parts.some(([className], index) =>
    className !== (children[index].className ?? ''))) {
    container.replaceChildren(...parts.map(([className, text]) => {
      if (!className) return document.createTextNode(text);
      const span = document.createElement('span');
      span.className = className;
      span.textContent = text;
      return span;
    }));
    return;
  }

  parts.forEach(([, text], index) => {
    if (children[index].textContent !== text) children[index].textContent = text;
  });
}
