// Small DOM controls shared by Ascend screens.

/** Create a text-safe DOM element. */
export function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

/** Create an accessible action button. */
export function button(text, className, handler, label) {
    const node = element('button', className, text);
    node.type = 'button';
    if (label) {
        node.setAttribute('aria-label', label);
        node.title = label;
    }
    node.addEventListener('click', handler);
    return node;
}

/** Open a native modal, restoring focus and removing its DOM on close. */
export function openDialog(title) {
    const dialog = element('dialog', 'ascend-dialog');
    const heading = element('h2', '', title);
    heading.id = `dialog-${crypto.randomUUID()}`;
    dialog.setAttribute('aria-labelledby', heading.id);
    const close = () => dialog.close();
    const header = element('div', 'dialog-heading');
    header.append(heading, button('Close', 'training-button', close, 'Close dialog'));
    const body = element('div', 'dialog-body');
    dialog.append(header, body);
    dialog.addEventListener('click', event => {
        if (event.target !== dialog) return;
        const bounds = dialog.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right ||
            event.clientY < bounds.top || event.clientY > bounds.bottom) close();
    });
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    document.body.append(dialog);
    dialog.showModal();
    return { dialog, body, close };
}
