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

/**
 * Create a decorative image from Ascend's illustrated control set.
 * @param {string} icon Asset name in assets/controls, e.g. 'arrow-up'.
 * @returns {HTMLImageElement}
 */
export function controlArt(icon) {
    const image = element('img', 'control-art');
    image.src = new URL(`../assets/controls/${icon}.png`, import.meta.url).href;
    image.alt = '';
    image.setAttribute('aria-hidden', 'true');
    return image;
}

/**
 * Create an artwork-only action button; the label stays available to assistive tech and tooltips.
 * @param {string} icon
 * @param {string} label
 * @param {string} className
 * @param {Function} handler
 * @returns {HTMLButtonElement}
 */
export function iconButton(icon, label, className, handler) {
    const node = button('', `${className} art-button`, handler, label);
    node.append(controlArt(icon));
    return node;
}

/** Open a native modal, restoring focus and removing its DOM on close. */
export function openDialog(title, closeIcon) {
    const dialog = element('dialog', 'ascend-dialog');
    const heading = element('h2', '', title);
    heading.id = `dialog-${crypto.randomUUID()}`;
    dialog.setAttribute('aria-labelledby', heading.id);
    const close = () => dialog.close();
    const header = element('div', 'dialog-heading');
    header.append(heading, closeIcon ?
        iconButton(closeIcon, 'Close dialog', 'training-icon', close) :
        button('Close', 'training-button', close, 'Close dialog'));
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

/**
 * Confirm a persisted removal and keep authoritative errors visible for retry.
 * @param {object} options
 * @returns {void}
 */
export function confirmRemoval({ title, message, onConfirm, onChanged, notify }) {
    const { body, close } = openDialog(title);
    body.append(element('p', 'library-note', message));
    const error = element('p', 'training-error');
    error.setAttribute('role', 'alert');
    const actions = element('div', 'library-actions');
    const cancel = button('Cancel', 'training-button', close);
    const remove = iconButton('remove', 'Delete', 'training-icon library-danger', async () => {
        remove.disabled = true;
        cancel.disabled = true;
        error.textContent = '';
        try {
            await onConfirm();
            await onChanged();
            close();
            notify('Deleted.');
        } catch (failure) {
            error.textContent = failure.message;
        } finally {
            remove.disabled = false;
            cancel.disabled = false;
        }
    });
    actions.append(cancel, remove);
    body.append(error, actions);
}
