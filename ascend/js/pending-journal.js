// Durable per-account journal for unacknowledged session operations.

/**
 * Open the IndexedDB-backed pending-operation journal.
 * @returns {Promise<{get: Function, put: Function, putMany: Function, remove: Function}>}
 */
export async function openPendingJournal() {
    const database = await new Promise((resolve, reject) => {
        const request = indexedDB.open('ascend-pending', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('operations');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error('Pending session storage is blocked by another tab.'));
    });

    function run(mode, operation) {
        return new Promise((resolve, reject) => {
            const transaction = database.transaction('operations', mode);
            const request = operation(transaction.objectStore('operations'));
            transaction.oncomplete = () => resolve(request?.result ?? null);
            transaction.onabort = () => reject(transaction.error || new Error('Pending session storage was aborted.'));
            transaction.onerror = () => reject(transaction.error);
        });
    }

    return {
        get: key => run('readonly', store => store.get(key)),
        put: (key, value) => run('readwrite', store => store.put(value, key)),
        putMany: entries => run('readwrite', store => {
            for (const [key, value] of entries) store.put(value, key);
        }),
        remove: key => run('readwrite', store => store.delete(key))
    };
}
